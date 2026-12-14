CREATE TABLE IF NOT EXISTS twin_renders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL,
  filename TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('image','obj','stl','gltf','glb')),
  mime TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'backdrop' CHECK(mode IN ('backdrop','overlay','focus')),
  opacity REAL NOT NULL DEFAULT 0.85,
  scale REAL NOT NULL DEFAULT 1.0,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  data_base64 TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  uploaded_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
