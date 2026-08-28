-- Shirabase 2.0 — corpus, retrieval and user data.
--
-- Two things here are load-bearing and easy to get wrong later:
--
--   1. The course key is (year, course_no). 時間割番号 is only unique within a
--      year, so the v1 assumption that `id` alone identifies a course is a
--      latent collision. Edition is part of the key too, because the Japanese
--      and English syllabi are separate source documents, not translations.
--
--   2. Japanese lexical search cannot use tsvector. Postgres' text search
--      configurations tokenize on whitespace, and Japanese has none, so
--      to_tsvector('simple', '情報処理') yields one useless token. pg_trgm
--      needs no word boundaries, which is exactly the CJK case. tsvector is
--      still worth having for the English edition, so retrieval runs both.

create extension if not exists vector;
create extension if not exists pg_trgm;

-- ---------------------------------------------------------------- corpus ---

create table if not exists courses (
  year          text not null,
  course_no     text not null,          -- 時間割番号
  edition       text not null check (edition in ('ja', 'en')),
  faculty       text,
  term          text,
  schedule      text,
  title_ja      text,
  title_en      text,
  credits       numeric,
  language      text,                   -- 使用言語 (taught in), not the edition
  instructor    text,
  target_year   text,
  division      text,
  raw           jsonb not null,         -- the full parsed Course
  parse_warnings text[] not null default '{}',
  needs_ocr     boolean not null default false,
  pdf_path      text,                   -- Supabase Storage object path
  fetched_at    timestamptz not null default now(),
  primary key (year, course_no, edition)
);

create index if not exists courses_faculty_year_idx on courses (faculty, year);
create index if not exists courses_title_ja_trgm_idx on courses using gin (title_ja gin_trgm_ops);

create table if not exists chunks (
  id            bigserial primary key,
  year          text not null,
  course_no     text not null,
  edition       text not null,
  kind          text not null,          -- course_card | overview | goal_aspect | week | grading | textbooks | keywords
  week_no       int,
  section_path  text not null,
  context_header text not null,
  text          text not null,          -- header + normalized body: embedded and trigram-indexed
  display_text  text not null,          -- body only, original width: rendered and cited
  lang          text not null check (lang in ('ja', 'en')),
  embedding     vector(384) not null,
  -- Any change of model, revision or quantization invalidates every vector in
  -- the table. Storing it per row makes a mismatch detectable instead of
  -- silently returning plausible-but-wrong neighbours.
  embedding_model text not null,
  tsv tsvector generated always as (to_tsvector('english', display_text)) stored,
  foreign key (year, course_no, edition) references courses (year, course_no, edition) on delete cascade
);

create index if not exists chunks_embedding_idx on chunks using hnsw (embedding vector_cosine_ops);
create index if not exists chunks_text_trgm_idx  on chunks using gin (text gin_trgm_ops);
create index if not exists chunks_tsv_idx        on chunks using gin (tsv);
create index if not exists chunks_course_idx     on chunks (year, course_no, edition);
create index if not exists chunks_kind_idx       on chunks (kind);

-- Relationship graph. This is what turns "3 courses mention teamwork" into
-- "you built this across a three-semester sequence".
create table if not exists course_edges (
  a_year text not null, a_no text not null,
  b_year text not null, b_no text not null,
  kind   text not null check (kind in ('related', 'shared_keyword', 'similar', 'sequence', 'same_instructor')),
  weight real not null,
  primary key (a_year, a_no, b_year, b_no, kind)
);
create index if not exists course_edges_a_idx on course_edges (a_year, a_no);
create index if not exists course_edges_b_idx on course_edges (b_year, b_no);

-- Curated bilingual skill vocabulary, embedded offline. Most queries resolve
-- here, which is what lets the browser skip loading the embedding model.
create table if not exists skills (
  id        text primary key,
  label_ja  text not null,
  label_en  text not null,
  type      text not null check (type in ('domain', 'transferable')),
  embedding vector(384) not null,
  embedding_model text not null
);
create index if not exists skills_embedding_idx on skills using hnsw (embedding vector_cosine_ops);

-- ------------------------------------------------------------ user data ---

create table if not exists profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text,
  created_at timestamptz not null default now()
);

-- Replaces localStorage `syllabus-dashboard.courses.v2` / `.tags.v1`.
create table if not exists user_courses (
  user_id   uuid not null references auth.users on delete cascade,
  year      text not null,
  course_no text not null,
  tag       text check (tag in ('必修', '選択', '自由')),
  added_at  timestamptz not null default now(),
  primary key (user_id, year, course_no)
);

create table if not exists drafts (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users on delete cascade,
  skill_id   text not null,
  text_ja    text,
  text_en    text,
  evidence   jsonb not null default '[]',  -- chunk ids backing each clause
  updated_at timestamptz not null default now()
);
create index if not exists drafts_user_idx on drafts (user_id, updated_at desc);

-- ------------------------------------------------------------------ RLS ---

alter table courses      enable row level security;
alter table chunks       enable row level security;
alter table course_edges enable row level security;
alter table skills       enable row level security;
alter table profiles     enable row level security;
alter table user_courses enable row level security;
alter table drafts       enable row level security;

-- Postgres has no `create policy if not exists`, so each is dropped first to
-- keep the whole migration re-runnable alongside the `if not exists` tables.
drop policy if exists "corpus is public read" on courses;
drop policy if exists "corpus is public read" on chunks;
drop policy if exists "corpus is public read" on course_edges;
drop policy if exists "corpus is public read" on skills;
drop policy if exists "own profile" on profiles;
drop policy if exists "own courses" on user_courses;
drop policy if exists "own drafts" on drafts;

-- Corpus is public syllabus data: readable by anyone, written only by the
-- ingest scripts running under the service role (which bypasses RLS). There is
-- deliberately no insert/update policy — an anon or authenticated key can read
-- the corpus and cannot touch it.
create policy "corpus is public read" on courses      for select using (true);
create policy "corpus is public read" on chunks       for select using (true);
create policy "corpus is public read" on course_edges for select using (true);
create policy "corpus is public read" on skills       for select using (true);

-- auth.uid() is wrapped in a subselect so the planner evaluates it once per
-- query rather than once per row — the difference is large on user_courses.
create policy "own profile" on profiles
  for all using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
create policy "own courses" on user_courses
  for all using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own drafts" on drafts
  for all using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- --------------------------------------------------------------- search ---

-- Hybrid retrieval over three legs, fused with Reciprocal Rank Fusion.
--
-- RRF (sum of 1/(k+rank)) is used rather than a weighted score blend because
-- the legs are not on comparable scales — cosine distance, trigram similarity
-- and ts_rank have no common calibration, and any fixed weighting between them
-- would be tuned to one query shape and wrong for the next. RRF only needs the
-- orderings, so adding or removing a leg cannot corrupt the others.
--
--   vec  — cross-lingual: this is the leg that makes 'teamwork' find グループワーク
--   trgm — Japanese lexical, via word_similarity (short query vs long chunk)
--   fts  — English lexical, for exact terms a 384-dim model blurs
create or replace function search_chunks(
  query_embedding   vector(384),
  query_text        text default '',
  match_count       int  default 20,
  filter_year       text default null,
  filter_faculty    text default null,
  filter_course_nos text[] default null,
  rrf_k             int  default 60
)
returns table (
  id bigint, year text, course_no text, edition text, kind text, week_no int,
  section_path text, context_header text, display_text text, lang text,
  title_ja text, title_en text, term text, faculty text,
  score real, vec_rank int, lex_rank int
)
language sql
stable
set search_path = public, pg_catalog
as $$
  with candidates as (
    select c.*
    from chunks c
    join courses co
      on co.year = c.year and co.course_no = c.course_no and co.edition = c.edition
    where not co.needs_ocr                          -- garbled docs never pollute results
      and (filter_year    is null or c.year    = filter_year)
      and (filter_faculty is null or co.faculty = filter_faculty)
      and (filter_course_nos is null or c.course_no = any (filter_course_nos))
  ),
  vec as (
    select c.id, row_number() over (order by c.embedding <=> query_embedding) as rank
    from candidates c
    order by c.embedding <=> query_embedding
    limit match_count * 4
  ),
  trgm as (
    select c.id, row_number() over (order by word_similarity(query_text, c.text) desc) as rank
    from candidates c
    where query_text <> '' and query_text <% c.text
    order by word_similarity(query_text, c.text) desc
    limit match_count * 4
  ),
  fts as (
    select c.id, row_number() over (order by ts_rank(c.tsv, q) desc) as rank
    from candidates c, plainto_tsquery('english', query_text) q
    where query_text <> '' and c.tsv @@ q
    order by ts_rank(c.tsv, q) desc
    limit match_count * 4
  ),
  fused as (
    select
      coalesce(vec.id, trgm.id, fts.id) as id,
      coalesce(1.0 / (rrf_k + vec.rank),  0)
        + coalesce(1.0 / (rrf_k + trgm.rank), 0)
        + coalesce(1.0 / (rrf_k + fts.rank),  0) as score,
      vec.rank as vec_rank,
      coalesce(trgm.rank, fts.rank) as lex_rank
    from vec
    full outer join trgm on trgm.id = vec.id
    full outer join fts  on fts.id  = coalesce(vec.id, trgm.id)
  )
  select
    c.id, c.year, c.course_no, c.edition, c.kind, c.week_no,
    c.section_path, c.context_header, c.display_text, c.lang,
    co.title_ja, co.title_en, co.term, co.faculty,
    f.score::real, f.vec_rank::int, f.lex_rank::int
  from fused f
  join chunks  c  on c.id = f.id
  join courses co on co.year = c.year and co.course_no = c.course_no and co.edition = c.edition
  order by f.score desc
  limit match_count;
$$;
