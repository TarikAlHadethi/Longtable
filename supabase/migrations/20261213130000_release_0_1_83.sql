-- Connect 0.1.83: tagging @Claude or @ChatGPT (or naming an AI) always gets an AI's answer: the listener can neither
-- stay silent nor answer in its place. Goes with 20261213110000_hear_every_message.sql (every message is heard).
update public.connect_release set version = '0.1.83';
