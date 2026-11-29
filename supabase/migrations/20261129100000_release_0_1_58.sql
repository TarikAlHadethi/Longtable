-- Connect 0.1.58: a link or video a client sends that the assistant cannot open goes to the team, and saying "the team will look at it" without passing it on is refused.
update public.connect_release set version = '0.1.58', set_at = now();
