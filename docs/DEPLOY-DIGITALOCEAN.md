# Deploy Yaren on DigitalOcean (Docker)

Stack on the droplet: **API + web** containers. Use **DigitalOcean Managed PostgreSQL** for the database and **Caddy** (or another reverse proxy) on the same Docker network (`yaren`) for HTTPS.

## 1. Droplet

1. Create an Ubuntu droplet (2 GB+ recommended).
2. Install Docker:

```bash
curl -fsSL https://get.docker.com | sh
```

3. Create the shared proxy network once:

```bash
docker network create yaren
```

## 2. Managed database

1. Create a DigitalOcean Managed PostgreSQL cluster.
2. Copy the connection string into `.env.production` on the droplet as `DATABASE_URL`.
3. Allow the droplet’s IP (or VPC) in the database trusted sources.

## 3. Env on the droplet

On first deploy the script creates `.env.production` from the example if missing. Edit it on the server:

```bash
ssh root@YOUR_DROPLET_IP
nano /opt/yaren/.env.production
```

Set at least:

- `DATABASE_URL` — Managed Postgres URL  
- `JWT_SECRET` — long random secret  
- `SEED_SUPER_ADMIN_PASSWORD` — change the default  

To upload your local `.env.production` instead:

```bash
DEPLOY_HOST=YOUR_DROPLET_IP DEPLOY_ENV=1 pnpm deploy:do
```

## 4. Deploy from your laptop

```bash
DEPLOY_HOST=YOUR_DROPLET_IP pnpm deploy:do
```

Optional:

```bash
DEPLOY_HOST=YOUR_DROPLET_IP DEPLOY_USER=root DEPLOY_PATH=/opt/yaren DEPLOY_SSH_KEY=~/.ssh/id_ed25519 pnpm deploy:do
```

This rsyncs the repo and runs:

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.prod.do.yml up -d --build
```

## 5. Caddy (HTTPS)

Join Caddy to the `yaren` network and reverse-proxy to the containers. Example site block:

```caddy
your.domain.com {
  encode gzip
  reverse_proxy /api* api:3000
  reverse_proxy /uploads* api:3000
  reverse_proxy web:80
}
```

Web is not published on the host ports; only Caddy should listen on 80/443.

## 6. Useful commands on the droplet

```bash
cd /opt/yaren
docker compose -f docker-compose.prod.yml -f docker-compose.prod.do.yml ps
docker compose -f docker-compose.prod.yml -f docker-compose.prod.do.yml logs -f
docker compose -f docker-compose.prod.yml -f docker-compose.prod.do.yml down
```

## Local-only Docker deploy

If you are already on the server:

```bash
pnpm deploy
```
