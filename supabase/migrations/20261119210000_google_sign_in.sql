-- Google sign-in: the Google account id ("sub") of users who signed in with Google.
-- Google-only accounts store an empty pass_hash, which never matches a password.
alter table public.users add column if not exists google_sub text;
create unique index if not exists users_google_sub on public.users(google_sub);
