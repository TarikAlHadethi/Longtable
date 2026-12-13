-- Connect 0.1.82: a call the database cancels for time is sent again (it was rolled back whole), so a listener's
-- decision or an answer is no longer lost to a slow moment; and a question put to the room is never left unanswered.
update public.connect_release set version = '0.1.82';
