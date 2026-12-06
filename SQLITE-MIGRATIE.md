# SQLite-versie

De appdata staat genormaliseerd in tabellen voor spelers, reserveringen, geblokkeerde datums, scores, logs, beheerders en e-mailkoppelingen. `public-schedule` heeft aparte tabellen voor spelers, reserveringen en metadata. De API bouwt hieruit hetzelfde JSON-formaat op voor de browser. Spelerswachtwoorden staan als scrypt-hashes in de aparte `users`-tabel. De JSON-export bevat de oorspronkelijke leesbare wachtwoorden; deel dat bestand niet.

## Data

De export bevat 13 spelers, 20 reserveringsdatums en 24 logs in `padel-data`, plus 14 spelers en 16 datums in `public-schedule`. Er zijn geen scores in de export.

## Starten

Kopieer de projectmap eerst naar WSL-opslag, bijvoorbeeld `~/padel-tracker`, en start Compose vanuit die kopie. Gebruik niet `/mnt/c` voor de actieve SQLite-map; SQLite WAL werkt daar niet betrouwbaar met Docker. Bij de volgende API-start zet de migratie de bestaande JSON-tabellen in één transactie om naar de genormaliseerde tabellen.

```sh
docker compose up -d --build
```

De site staat op `http://localhost:8081`. De API draait in Docker en gebruikt `./data` op het WSL-bestandssysteem; daar wordt ook de actieve SQLite-database bijgewerkt. De bestaande Nginx-container op poort 8080 blijft intact.

## Beheerders

De beheeraccounts zijn `jzrvnk`, `frans` en `admin`. Stel voor elk account een wachtwoord in met `docker compose exec -it padel-api node set-password.js gebruikersnaam --admin`. Gewone spelers kunnen reserveringen opslaan; beheerders kunnen ook overige data wijzigen.

Maak periodiek een back-up van het Docker-volume `padel-tracker-data`. Pushmeldingen zijn nog niet gemigreerd.
