-- Connect 0.1.99: the page wakes its person's own connection the moment they press Send (bridge /wake), and it looks for
-- the work every 150 ms for a little while after.
update public.connect_release set version = '0.1.99';
