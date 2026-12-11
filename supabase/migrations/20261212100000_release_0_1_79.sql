-- Connect 0.1.79: the plugin's start-up check names every file it runs from the plugin's own folder, as Anthropic's
-- directory requires (start.sh, start.ps1). The connection's own code is unchanged.
update public.connect_release set version = '0.1.79';
