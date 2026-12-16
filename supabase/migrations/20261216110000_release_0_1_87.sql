-- Connect 0.1.87: the listener decides who a message is said to from the conversation (who was talking to whom, and
-- when each person last wrote), never from who is around; only an @tag is a fixed rule.
update public.connect_release set version = '0.1.87';
