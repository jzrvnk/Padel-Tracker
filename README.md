# Padel Tracker

De website wordt als statische site gepubliceerd op [jzrvnk.github.io/Padel-Tracker](https://jzrvnk.github.io/Padel-Tracker/). De site haalt gegevens op uit de Node.js API; die API en SQLite blijven op de eigen server achter `https://vrijdagpadel.duckdns.org`.

GitHub Pages ontvangt alleen de websitebestanden. API-code, Docker-configuratie en de SQLite-database worden niet naar Pages gepubliceerd. De database staat lokaal in `data/padel.sqlite` en is uitgesloten van Git.

## Eenmalig instellen in GitHub

Ga in de repository naar **Settings → Pages → Build and deployment → Source** en kies **GitHub Actions**. Daarna publiceert iedere push naar `main` de website automatisch.

## API-server

De server draait Docker voor de SQLite-API en Caddy als HTTPS-proxy; Caddy serveert geen websitebestanden. `https://vrijdagpadel.duckdns.org/api` gaat naar de API, en de root van dat domein verwijst door naar GitHub Pages.

De browser stuurt bij inloggen een bearer-token naar de API. De API accepteert browserverzoeken alleen van GitHub Pages, de bestaande DuckDNS-site en de lokale ontwikkeladressen uit `CORS_ORIGINS` in `.env`.

Zet op de server de bestaande database in `data/padel.sqlite` **voordat** je de API start. Houd dit bestand op de server en neem het nooit op in een Git-commit. Start daar de API en Caddy met:

```sh
docker compose --profile server up -d --build
```

Zie [SQLITE-MIGRATIE.md](SQLITE-MIGRATIE.md) voor de gegevensindeling en accountinformatie.

## Lokaal starten

Start vanuit een Linux- of WSL-map (niet vanuit `/mnt/c`, waar SQLite WAL niet betrouwbaar werkt) voor een lokale preview met API:

```sh
docker compose --profile local up -d --build
```

De lokale preview staat op `http://localhost:8081` en gebruikt dezelfde-origin `/api`. De API gebruikt `./data` als persistente opslag.
