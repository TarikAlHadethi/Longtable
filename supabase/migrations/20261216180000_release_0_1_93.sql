-- Connect 0.1.93: talking into the box keeps the speech model loaded between asks (about 0.4 s for a few seconds of
-- speech instead of 2), and drops Whisper's own bracketed words such as "(mimicking)". A person's own Claude, asked
-- for something it lacks, offers a sensible example to go ahead with, and knows it has the web even where it said
-- otherwise earlier in the chat.
update public.connect_release set version = '0.1.93';
