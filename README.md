# Padel Tracker (SQLite)

Zelfgehoste kopie van de Padel Tracker. Nginx serveert de statische pagina's; de Node.js API en SQLite-database draaien intern in Docker. De database staat in `./data/padel.sqlite`.

Zie [SQLITE-MIGRATIE.md](SQLITE-MIGRATIE.md) voor de data-indeling, beheerdersaccounts en Dockerstart.

Kopieer de map naar WSL-opslag en start Compose vanuit daar; gebruik niet `/mnt/c` voor de actieve SQLite-map:

```sh
docker compose up -d --build
```

De Padel-site staat op `http://localhost:8081`. De API en actieve SQLite draaien in Docker met `./data` op het WSL-bestandssysteem. De bestaande Nginx-container op poort 8080 blijft actief.
