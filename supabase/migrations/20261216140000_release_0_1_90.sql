-- Connect 0.1.90: a computer that has Longtable as the Claude Code plugin keeps itself up to date too. Claude Code does
-- not refresh a plugin from a marketplace outside Anthropic's by itself, so the connection asks it to (its marketplace,
-- then the plugin) and starts the newer plugin's own setup, which moves the connection.
update public.connect_release set version = '0.1.90';
