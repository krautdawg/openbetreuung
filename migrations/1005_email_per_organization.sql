-- One address may have an account with several organisations of an installation: whether another customer knows the
-- address is nobody's business, and an invitation must not keep its owner from an account of their own.
drop index app_user_email_key;
create unique index app_user_email_key on app_user (organization_id, lower(email));
-- Signing in and the forgotten password look the address up first.
create index app_user_email_idx on app_user (lower(email));
