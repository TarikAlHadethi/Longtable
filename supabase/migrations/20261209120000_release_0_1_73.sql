-- Connect 0.1.73: the Claude Code plugin. A run that is not the person's own Claude Code in their own folder gets their
-- own instructions and Claude memory loaded by Claude Code itself (through links the connection makes for that run),
-- never read by the connection; conversations are never read. The folders offered come from Claude Code's own list.
-- A copy installed as the plugin takes its updates only through the plugin.
update public.connect_release set version = '0.1.73';
