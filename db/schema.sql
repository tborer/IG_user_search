-- Schema for the Instagram lead finder. Safe to run more than once.

CREATE TABLE IF NOT EXISTS keywords (
  id                 SERIAL PRIMARY KEY,
  term               TEXT NOT NULL UNIQUE,          -- hashtag without '#', or a keyword phrase
  kind               TEXT NOT NULL DEFAULT 'both'   -- 'hashtag' | 'web' | 'both'
                       CHECK (kind IN ('hashtag', 'web', 'both')),
  city               TEXT,                          -- added to web queries when web_query is empty
  web_query          TEXT,                          -- full query override for the web search
  enabled            BOOLEAN NOT NULL DEFAULT TRUE,
  post_count         INTEGER,                       -- recorded by hand from the Instagram app
  post_count_checked DATE,
  origin             TEXT NOT NULL DEFAULT 'you',   -- 'you' | 'suggested'
  notes              TEXT NOT NULL DEFAULT '',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_run_at        TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS leads (
  id              SERIAL PRIMARY KEY,
  username        TEXT NOT NULL UNIQUE,             -- lowercase, no '@'
  account_type    TEXT NOT NULL DEFAULT 'unknown'
                    CHECK (account_type IN ('unknown', 'personal', 'professional')),
  display_name    TEXT,
  bio             TEXT,
  website         TEXT,
  followers       INTEGER,
  media_count     INTEGER,
  found_on        TEXT,                             -- post or page URL where the lead was found
  sources         TEXT[] NOT NULL DEFAULT '{}',     -- e.g. 'web:omaha moms', 'tagged-you', 'manual'
  stage           TEXT NOT NULL DEFAULT 'new'
                    CHECK (stage IN ('new','qualified','contacted','follow_up','replied','won','closed')),
  close_reason    TEXT
                    CHECK (close_reason IS NULL OR close_reason IN ('not_a_fit','no_reply','under_18','do_not_contact','other')),
  do_not_contact  BOOLEAN NOT NULL DEFAULT FALSE,
  tags            TEXT[] NOT NULL DEFAULT '{}',
  notes           TEXT NOT NULL DEFAULT '',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  enriched_at     TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS leads_stage_idx ON leads (stage);
CREATE INDEX IF NOT EXISTS leads_created_idx ON leads (created_at DESC);

-- Small copies of public profile images. Kept apart from leads so that lists stay fast.
CREATE TABLE IF NOT EXISTS lead_images (
  lead_id      INTEGER PRIMARY KEY REFERENCES leads(id) ON DELETE CASCADE,
  image_data   BYTEA NOT NULL,                      -- WebP, 320 px at most
  image_source TEXT NOT NULL CHECK (image_source IN ('meta', 'google')),
  image_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Which keyword(s) found each lead, for results per term.
CREATE TABLE IF NOT EXISTS lead_keywords (
  lead_id    INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  keyword_id INTEGER NOT NULL REFERENCES keywords(id) ON DELETE CASCADE,
  found_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (lead_id, keyword_id)
);

CREATE TABLE IF NOT EXISTS activity (
  id         SERIAL PRIMARY KEY,
  lead_id    INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,                         -- 'found' | 'stage' | 'note' | 'enriched' | 'edit'
  text       TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS activity_lead_idx ON activity (lead_id, created_at DESC);

-- Single row holding the Instagram connection.
CREATE TABLE IF NOT EXISTS settings (
  id               INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  ig_user_id       TEXT,
  ig_username      TEXT,
  page_id          TEXT,
  page_name        TEXT,
  token_enc        TEXT,                            -- AES-256-GCM encrypted user access token
  token_expires_at TIMESTAMPTZ,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- API usage per calendar month (YYYY-MM).
CREATE TABLE IF NOT EXISTS usage (
  month         TEXT PRIMARY KEY,
  brave_queries INTEGER NOT NULL DEFAULT 0,         -- no longer used
  graph_calls   INTEGER NOT NULL DEFAULT 0
);

-- Web searches moved from Brave to SerpApi in December 2026.
ALTER TABLE usage ADD COLUMN IF NOT EXISTS web_searches INTEGER NOT NULL DEFAULT 0;

-- Where the next web search of a term continues. The position only counts for the
-- query it was reached with, so a changed query starts from the top.
ALTER TABLE keywords ADD COLUMN IF NOT EXISTS next_page INTEGER NOT NULL DEFAULT 0;
ALTER TABLE keywords ADD COLUMN IF NOT EXISTS next_page_query TEXT;

-- Hashtags searched through the Graph API (Phase 2): 30 unique per rolling 7 days.
CREATE TABLE IF NOT EXISTS hashtag_usage (
  hashtag       TEXT PRIMARY KEY,
  first_used_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Starter keyword library (December 2026). Only loaded into an empty library, so
-- terms you remove don't come back when this runs again.
INSERT INTO keywords (term, kind, city, web_query, notes)
SELECT * FROM (VALUES
  ('omahamoms',            'both', 'Omaha', 'site:instagram.com omaha moms',                 'Strong fit for the 18 to 45 audience'),
  ('omahasingles',         'both', 'Omaha', 'site:instagram.com omaha singles',              ''),
  ('dundeeomaha',          'both', 'Omaha', 'site:instagram.com dundee omaha',               'Neighborhood'),
  ('downtownomaha',        'both', 'Omaha', 'site:instagram.com downtown omaha',             'Neighborhood. Expect many business accounts.'),
  ('blackstoneomaha',      'both', 'Omaha', 'site:instagram.com blackstone omaha',           'Neighborhood'),
  ('bensonomaha',          'both', 'Omaha', 'site:instagram.com benson omaha',               'Neighborhood'),
  ('capitoldistrictomaha', 'both', 'Omaha', 'site:instagram.com "capitol district" omaha',   'Neighborhood. Replaces #capitoldistrict (also used for Albany, NY).'),
  ('creightonuniversity',  'both', 'Omaha', 'site:instagram.com creighton omaha',            'Students. Review ages carefully.'),
  ('omavs',                'both', 'Omaha', 'site:instagram.com omavs',                      'UNO athletics. Review ages carefully.'),
  ('fitness',              'web',  'Omaha', 'site:instagram.com omaha fitness',              'Web only: #fitness is global')
) AS starter (term, kind, city, web_query, notes)
WHERE NOT EXISTS (SELECT 1 FROM keywords);
