# Deploy Yaren on DigitalOcean (Docker + host Nginx)

Stack:

- **Docker**: `api` + `web` (web already proxies `/api` and `/uploads` to the API)
- **Host Nginx**: public `80`/`443` for `operation.yaren.health`, proxies to `127.0.0.1:8080`
- **Certbot**: HTTPS certificates
- **Managed PostgreSQL**: set in `.env.production`

## 1. Droplet prep

```bash
curl -fsSL https://get.docker.com | sh
sudo apt update
sudo apt install -y nginx certbot python3-certbot-nginx
```

## 2. App files

```bash
sudo mkdir -p /opt/yaren
cd /opt/yaren
# git clone …  or rsync/scp the project here
cp .env.production.example .env.production
nano .env.production
```

Set `DATABASE_URL`, `JWT_SECRET`, and change `SEED_SUPER_ADMIN_PASSWORD`.  
Allow this droplet’s IP in the Managed Postgres trusted sources.

## 3. Start containers

```bash
cd /opt/yaren
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml ps
```

Web listens only on localhost:8080.

## 4. Nginx site

```bash
sudo cp /opt/yaren/deploy/nginx/operation.yaren.health.conf /etc/nginx/sites-available/operation.yaren.health
sudo ln -sf /etc/nginx/sites-available/operation.yaren.health /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
```

## 5. DNS + HTTPS

Point `operation.yaren.health` A record to the droplet IP, then:

```bash
sudo certbot --nginx -d operation.yaren.health
```

Certbot will edit the same site file and enable HTTPS.

## 6. Updates later

```bash
cd /opt/yaren
git pull   # or re-rsync
docker compose -f docker-compose.prod.yml up -d --build
```

## Useful checks

```bash
curl -I http://127.0.0.1:8080/
curl -I https://operation.yaren.health/
docker compose -f docker-compose.prod.yml logs -f api
```

## Demo data

Replaces **all** patients, visits, appointments and invoices with generated demo data. Staff, clinics, hotels, services and prices stay. Deploy the latest code first, then on the droplet:

```bash
cd /opt/yaren
bash scripts/demo-data/seed-digitalocean.sh            # preview: shows what would be deleted
bash scripts/demo-data/seed-digitalocean.sh --replace  # backs up, then replaces
bash scripts/demo-data/seed-digitalocean.sh --restore /opt/yaren-backups/<folder>  # undo
```

The site is offline while it runs. Backups contain patient data; they are kept in `/opt/yaren-backups`.
