-- Connect 0.1.63: a person's own Claude can watch a video from a link it finds anywhere (an older message, a screenshot),
-- and a question about "the link" or "the video" fetches the newest one people sent, however old.
update public.connect_release set version = '0.1.63', set_at = now();
