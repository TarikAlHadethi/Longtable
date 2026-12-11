-- Connect 0.1.77: the plugin's start-up check runs in sh, Git Bash or PowerShell without Node.js; with no Node.js it
-- has Claude offer, once, to install it. The connection's own code is unchanged.
update public.connect_release set version = '0.1.77';
