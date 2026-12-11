# The Apricot — restaurant website redesign

[![tests](https://github.com/Nar1lyass/the-apricot-site/actions/workflows/test.yml/badge.svg)](https://github.com/Nar1lyass/the-apricot-site/actions/workflows/test.yml)

A full-stack website for **The Apricot**, a Caucasian restaurant in Prague: a scroll-driven 3D homepage, a native menu with 150 items, online table booking, guest emails and an admin panel for the staff. The site is in three languages: Czech, English and Russian.

**[▶ Live demo](https://nar1lyass.github.io/the-apricot-site/)** · [Menu page](https://nar1lyass.github.io/the-apricot-site/menu.html)

> Concept redesign and portfolio project. It is not the restaurant's official website and is not affiliated with it. The live demo is the static frontend, so booking runs in demo mode there. The backend and admin panel run with `npm start` (see below).

![Homepage hero: live mangal fire video behind the headline](docs/screenshots/home-hero.jpg)

## Highlights

- **Scroll-scene homepage.** A sticky stage of six scenes, each animated from scroll progress through CSS custom properties:
  - mangal fire;
  - paper collage;
  - an apricot that opens into khachapuri;
  - a 3D ring of signature dishes;
  - a terracotta gallery;
  - business lunch.
  
  The animation loop is time-based, sleeps when idle and only writes values that changed. Each scene was profiled and tuned for smooth scrolling.
- **Native menu instead of a Google Drive PDF.** It has 80 dishes in 15 categories and 70 drinks in 7, with photos, prices, weights, allergens, filters and search.
- **Online booking.** Guests see only free 15-minute slots, based on seats and visit length. Each booking gets a code, and the staff get a Telegram or webhook notification.
- **Guest emails.** The SMTP client is written from scratch with no libraries. It sends four kinds of email in the guest's language:
  - received;
  - confirmed or cancelled;
  - a reminder the day before;
  - a one-click self-cancel link.
- **Admin panel.**
  - Bookings by day, with confirm / arrived / no-show / cancel.
  - Prices, availability and dish photo upload (resized in the browser, validated on the server).
  - A weekly business-lunch editor with "copy last week".
- **Three languages (CS / EN / RU).** Detected from the browser and remembered, covering the site, the emails and the menu.
- **Readability rule.** Text never sits on a busy background: every text block has its own scrim or card.

## Screenshots

| | |
|---|---|
| ![About collage](docs/screenshots/home-about.jpg) | ![It begins with fire](docs/screenshots/home-fire.jpg) |
| ![Signature dishes ring](docs/screenshots/home-signature.jpg) | ![Gallery](docs/screenshots/home-gallery.jpg) |
| ![Business lunch with today's menu](docs/screenshots/home-lunch.jpg) | ![Booking form with free time slots](docs/screenshots/home-booking.jpg) |
| ![Menu page](docs/screenshots/menu.jpg) | ![Admin: weekly business lunch](docs/screenshots/admin-lunch.jpg) |

**Admin panel:** bookings and menu management

![Admin: bookings](docs/screenshots/admin-bookings.jpg)
![Admin: menu and photos](docs/screenshots/admin-menu.jpg)

**Mobile**

<img src="docs/screenshots/mobile-home.jpg" width="260" alt="Mobile homepage"> <img src="docs/screenshots/mobile-menu.jpg" width="260" alt="Mobile menu">

## Tech

- **Backend:** Node.js 22 with no npm dependencies.
  - `node:http` server and a small router.
  - Built-in `node:sqlite` database.
  - SMTP client (implicit TLS and STARTTLS).
  - Telegram and webhook notifications.
  - Scheduled reminder emails.
- **Frontend:** vanilla HTML, CSS and ES modules, with no framework and no build step.
  - 3D comes from CSS transforms driven by scroll.
  - Video uses WebM/MP4 with byte-range streaming.
- **Security:**
  - scrypt password hashing;
  - HttpOnly session cookies, a CSRF token and an Origin check;
  - strict Content Security Policy;
  - rate limits;
  - upload checks by magic bytes;
  - constant-time token comparison;
  - a honeypot against spam bots.
- **Tests:** 22 API and security tests with the built-in `node --test` runner.
- **Deploy:** Dockerfile and `docker-compose.yml`, plus an HTTPS reverse proxy (Caddy example).

## Run locally

Requires Node.js 22.13+.

```bash
npm start      # http://localhost:3000, admin at /admin
```

```bash
npm test       # 22 tests
```

On first start without `ADMIN_PASSWORD`, the server prints a generated admin password once. Configuration (admin password, Telegram, SMTP) lives in `.env`; see `.env.example`.

## Project structure

```
server/        HTTP server, API routes, SQLite, mail, reminders, security
public/        site pages, CSS, JS modules, images, admin panel
data/          menu seed (dishes + drinks, CS/EN/RU)
test/          API and security tests
docs/          screenshots, deployment guide (RU)
```

The deployment and operations guide for the restaurant staff is in Russian: [docs/DEPLOY.ru.md](docs/DEPLOY.ru.md).

---

Menu texts and photos belong to The Apricot restaurant and are used here for demonstration only.
