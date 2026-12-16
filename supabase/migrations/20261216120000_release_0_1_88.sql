-- Connect 0.1.88: the listener answers in plain JSON, checked by the connection, instead of Claude Code's structured
-- output (a second turn with the model): a decision in about 2 seconds instead of 4 to 6.
update public.connect_release set version = '0.1.88';
