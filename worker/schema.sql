CREATE TABLE IF NOT EXISTS memes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT    NOT NULL,
  author     TEXT    NOT NULL,
  type       TEXT    NOT NULL,   -- image MIME type
  size       INTEGER NOT NULL,   -- image size in bytes
  ip         TEXT    NOT NULL,   -- hashed uploader IP, for rate limiting
  created_at INTEGER NOT NULL
);

-- Image bytes, split into pieces because a D1 row holds at most 2 MB.
CREATE TABLE IF NOT EXISTS chunks (
  meme_id INTEGER NOT NULL,
  idx     INTEGER NOT NULL,
  data    BLOB    NOT NULL,
  PRIMARY KEY (meme_id, idx)
);

CREATE TABLE IF NOT EXISTS votes (
  meme_id INTEGER NOT NULL,
  voter   TEXT    NOT NULL,      -- random id kept in the voter's browser
  ip      TEXT    NOT NULL,      -- hashed voter IP, to cap votes per network
  PRIMARY KEY (meme_id, voter)
);
