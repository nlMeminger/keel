-- Runs once on first Postgres container init (docker-entrypoint-initdb.d).
-- Real financial data lives in "<database>_prod", a sibling of the dev DB
-- (same convention as 01-create-test-db.sql's "_test" sibling), kept separate
-- so local dev/test work never reads or writes real data by accident.
CREATE DATABASE keel_prod;
