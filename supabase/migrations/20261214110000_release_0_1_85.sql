-- Connect 0.1.85: only an @tag forces an AI's answer (a plain "claude" in a sentence is the listener's to judge), and
-- an answer that says a file is attached when none is goes back to its AI once, to attach it or say where it is.
update public.connect_release set version = '0.1.85';
