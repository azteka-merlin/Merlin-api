ALTER TABLE custom_games
  ADD COLUMN access_license_ids_json TEXT NOT NULL DEFAULT '[]';
