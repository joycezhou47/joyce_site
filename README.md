# joycezhou.here

Personal website running on **Docker Compose + Caddy** with automatic HTTPS and isolated sub-URL apps.

## Current Routes
* `/` — Main personal landing page (`site/`)
* `/funnyquiz/` — Modernized Django 5.2 app imported from `joycezhou47/funnyquizsite` (`apps/funnyquiz/`)
* `/prisoner/` — Pure-frontend Prisoner's Dilemma population simulator (`apps/prisoner/`)

## Deploying Updates to the VPS
From Windows PowerShell in `c:\agy\joyce_site`:
```powershell
scp -r Caddyfile docker-compose.yml .env.example site apps README.md joycezhou@joycezhou.here:~/site/
ssh joycezhou@joycezhou.here "cd ~/site && docker compose up -d --build"
```

## Useful VPS Commands
```bash
# View running containers
docker compose ps

# View live logs
docker compose logs -f

# Run Django tests inside funnyquiz
docker compose run --rm funnyquiz python manage.py test
```

## How to Add a New Sub-URL App (e.g. `/myapp/`)
1. Create a folder `apps/myapp/` with its own `Dockerfile` listening on a port (e.g. `3000` or `8000`).
2. Add a new service `myapp:` in `docker-compose.yml` (no `ports:` needed—only Caddy exposes 80/443).
3. Add a route block in `Caddyfile`:
   ```caddy
   redir /myapp /myapp/ 308
   handle /myapp/* {
       reverse_proxy myapp:3000
   }
   ```
4. Add a card linking to `/myapp/` in `site/index.html`.
5. Upload/push changes and run `docker compose up -d --build` on the VPS.
