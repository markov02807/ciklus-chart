# Ciklus Chart

Jednostavan grafikon u stilu TradingView-a za analizu ciklusa: BTC, BTC/zlato, S&P 500, srebro, zlato i DXY. Radi u browseru na računaru i telefonu.

**Otvori aplikaciju: https://ciklus-chart.ciklus-chart.workers.dev**

Napravi besplatan nalog (korisničko ime ili mejl, i lozinka) i crtaj. Grafikoni kreću prazni, a tvoje crteže vidiš samo ti. Isti su na svakom uređaju na kom se prijaviš.

- **Lozinka:** zapamti je. Mejl služi samo za prijavu i na njega se ništa ne šalje, pa zaboravljena lozinka ne može da se vrati.
- **Rezervna kopija:** Podešavanja → Podaci → „Izvezi crteže (JSON)“. Isti fajl može da se uveze u drugi nalog.
- **Promena lozinke i brisanje naloga:** Podešavanja → Nalog. Brisanje naloga briše i sve crteže.

### Dnevni S&P 500 (opciono)

Sve radi odmah, osim dnevnog i nedeljnog S&P 500. Te podatke daje FRED (Federal Reserve Bank of St. Louis). Zaštićeni su autorskim pravom (S&P Dow Jones Indices), pa svako koristi svoj besplatan ključ. Bez ključa radi mesečni S&P 500, od 1871. godine.

1. Napravi nalog na https://fredaccount.stlouisfed.org i u delu „API Keys“ zatraži ključ.
2. U aplikaciji otvori Podešavanja → Podaci, upiši ključ i klikni „Sačuvaj“.

## Šta aplikacija ima

**Simboli:** BTC/USDT, BTC/zlato (u gramima), S&P 500, srebro, zlato i DXY.

**Timeframe-ovi:** M, W, D, 4h i 1h. S&P 500 i DXY imaju samo D, W i M, jer za njih nema besplatnih podataka unutar dana.

**Alati za crtanje**

- linija između dve tačke
- horizontalna linija i horizontalni zrak
- vertikalna linija
- pravougaonik
- strelice gore i dole, sa automatskim brojanjem sveća od prethodne strelice
- tekst
- merač: razlika u ceni i %, broj sveća i dana

**Podešavanja elementa**

- boja, debljina i stil linije
- tekst uz element, sa izborom pozicije
- veličina, podebljan i kurziv tekst, pozadina teksta
- oznaka cene ili datuma na osi

**Vidljivost po timeframe-u:** novi element se podrazumevano vidi samo na timeframe-u na kom je nacrtan. Za svaki element može da se izabere bilo koja kombinacija (dugme sa nazivima timeframe-ova na plutajućoj traci).

**Rad sa elementima**

- Magnet: strelice se lepe za dno ili vrh sveće, ostalo za OHLC. Držanje Cmd/Ctrl lepi i kada je magnet isključen.
- Elementi se mogu zaključati i kopirati, i na drugi simbol.
- Poništi i ponovi.
- Lista svih elemenata.
- Svi crteži se mogu sakriti jednim dugmetom.
- Izvoz i uvoz u JSON (rezervna kopija i prenos u drugu kopiju aplikacije).

**Izgled**

- Gotove teme: crno-belo, zeleno-crveno i tamna.
- Posebno se biraju boje pozadine, mreže i svake od šest boja sveća.
- Tip grafikona: sveće, barovi ili linija.
- Volume, logaritamska i obrnuta skala.

**Ostalo**

- Jezik: srpski ili engleski.
- Vremenska zona za 1h/4h: UTC, Beograd ili lokalna.
- Uživo cene i odbrojavanje do zatvaranja sveće (BTC, BTC/zlato, zlato, srebro).
- Na telefonu su alati dole, a podešavanja se otvaraju kao donji panel. Stranica može da se doda na početni ekran telefona.

## Prečice

Kao na TradingView-u. Na Mac-u je Cmd taster ⌘, a Alt je ⌥ (Option). Sve prečice su i u aplikaciji: Podešavanja → Prečice (Cmd/Ctrl+/).

| Prečica | Radnja |
|---|---|
| Alt+T | linija između dve tačke |
| Alt+H | horizontalna linija |
| Alt+J | horizontalni zrak |
| Alt+V | vertikalna linija |
| Alt+Shift+R | pravougaonik |
| Shift+klik | privremeni merač (nestaje na sledeći klik ili Esc) |
| Esc | otkazuje crtanje ili izbor |
| Cmd/Ctrl (drži) dok crtaš ili razvlačiš tačku | tačka se lepi za vrh ili dno sveće (pravougaonik), a kod ostalih alata za najbliži OHLC |
| Shift (drži) dok crtaš | linija vodoravno ili pod 45°, pravougaonik kao kvadrat |
| Shift+prevlačenje elementa | pomera ga samo vodoravno ili samo uspravno |
| Cmd/Ctrl+prevlačenje elementa | pravi kopiju |
| strelice (izabran element) | pomeraju element za jednu sveću ili jedan piksel |
| Cmd/Ctrl+C, Cmd/Ctrl+V | kopira i lepi element, i na drugi simbol |
| Del | briše izabrani element |
| srednji klik na element | briše element |
| dvoklik ili dvostruki dodir | otvara podešavanja elementa |
| Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z | poništi, ponovi |
| Cmd/Ctrl+Alt+H | sakrij ili prikaži sve crteže |
| prevlačenje praznog dela | pomera chart u svim pravcima (gore-dole isključuje auto skalu) |
| točkić | zum |
| Shift+točkić | pomera chart levo-desno |
| ← / → | jedna sveća levo ili desno |
| Cmd/Ctrl+← / → | više sveća odjednom |
| Cmd/Ctrl+↑ / ↓ | zum |
| prevlačenje ose cene ili vremena | menja razmeru |
| dvoklik na osu cene | auto skala |
| Alt+R | vraća podrazumevan prikaz |
| Alt+L | log skala |
| Alt+I | obrnuta skala cene |
| Alt+G | idi na datum |
| Cmd/Ctrl+/ | lista prečica |

## Izvori cena

Svi izvori su javni i besplatni i koriste se onako kako dozvoljavaju. Cene preuzima browser direktno od izvora, osim S&P 500, koji ide preko servera aplikacije, sa tvojim ključem.

| Simbol | Uživo i 1h/4h | Istorija | Napomena |
|---|---|---|---|
| BTC/USDT | Binance | Bitfinex od 31.3.2013, Binance od 17.8.2017 | Rani Bitfinex podaci su očišćeni od pogrešnih transakcija |
| BTC/zlato | Binance (BTC) i Binance Futures XAUUSDT | od 2013 | BTC ÷ cena 1 g zlata. 1h/4h od 11.12.2025 |
| Zlato | Binance Futures XAUUSDT (od 11.12.2025) | Narodna banka Poljske (NBP) od 2.1.2013. Mesečno: Svetska banka od 1960 | Pre decembra 2025 postoje samo dnevna zatvaranja |
| Srebro | Binance Futures XAGUSDT (od 7.1.2026) | Bitfinex XAGF0 od 26.10.2020 | Nerealni fitilji su odsečeni |
| S&P 500 | nema | FRED dnevno, poslednjih 10 godina (tvoj ključ). Mesečno: Robert Shiller od 1871 | Dnevni i nedeljni samo uz besplatan FRED ključ |
| DXY | nema | Izračunat iz ECB kurseva (Frankfurter) od 4.1.1999 | Obično odstupa manje od 0,5% od zvaničnog DXY |

Kod zlata i srebra Binance trguje i vikendom. Ta trgovina se pripaja petkovoj sveći, pa nedelja ima 5 dnevnih sveća, kao na TradingView-u.

Binance nije dostupan iz nekih zemalja (na primer iz SAD). Odatle BTC, zlato i srebro neće raditi.

## Za programere

### Svoja kopija na Cloudflare-u (besplatno)

Ko želi potpuno odvojenu aplikaciju, sa svojom bazom i adresom, može da je napravi dugmetom. Potrebni su besplatan GitHub i Cloudflare nalog. Baza se pravi sama.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/markov02807/ciklus-chart)

Isto može i iz terminala, posle `npm install`:

```bash
npx wrangler login
```

```bash
npm run deploy
```

Registracija je otvorena za svakoga ko ima adresu. Kada napraviš svoj nalog, možeš da je zatvoriš: u `wrangler.jsonc` promeni `SIGNUPS` u `"closed"` i ponovo objavi.

### Prijava preko Google-a i GitHub-a (opciono)

Dugme se pojavi na ekranu za prijavu čim se postave ključevi tog servisa. Oba su besplatna. `ADRESA` je adresa tvoje aplikacije, na primer `https://ciklus-chart.ciklus-chart.workers.dev`.

| Servis | Gde se prave ključevi | Adresa za povratak (redirect / callback URL) |
|---|---|---|
| Google | https://console.cloud.google.com/auth/clients (tip „Web application“; u delu Audience izaberi External, pa „Publish app“) | `ADRESA/api/auth/google/callback` |
| GitHub | https://github.com/settings/applications/new | `ADRESA/api/auth/github/callback` |

Svaka komanda pita za vrednost. Ključevi se čuvaju kao tajne na Cloudflare-u i ne idu u kod:

```bash
npx wrangler secret put GOOGLE_CLIENT_ID
```

```bash
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

Za GitHub su imena `GITHUB_CLIENT_ID` i `GITHUB_CLIENT_SECRET`. Nalog preko Google-a ili GitHub-a je poseban nalog: ne spaja se sa nalogom koji ima isti mejl i lozinku, jer taj mejl nije proveren.

### Pokretanje na računaru

Potreban je Node.js 22.12 ili noviji.

```bash
git clone https://github.com/markov02807/ciklus-chart.git
```

```bash
cd ciklus-chart
```

```bash
npm install
```

```bash
npm run dev
```

Aplikacija je na http://localhost:8787. Lokalna baza se pravi sama, u fascikli `.wrangler`, i nema veze sa nalozima na internetu.

### Kako su zaštićeni nalozi

- Lozinka ne stiže na server. Browser od nje računa ključ (PBKDF2, 600.000 koraka), a u bazi je samo HMAC tog ključa sa nasumičnom soli.
- Kod prijave preko Google-a ili GitHub-a čuvaju se samo ID korisnika i mejl (Google) ili korisničko ime (GitHub). Njihova lozinka nikad ne stiže do aplikacije.
- Prijava je nasumičan token. U bazi je njegov SHA-256 i važi godinu dana. Promena lozinke odjavljuje ostale uređaje.
- Svaki upit nad podacima ide preko naloga iz prijave, pa niko ne može da pročita ili izmeni tuđe crteže.
- Broj prijava, registracija i upisa je ograničen, kao i veličina sačuvanih crteža (500 KB po simbolu).
- Vlasnik servera, kao i kod svake veb aplikacije, ima pristup bazi u kojoj su crteži i FRED ključevi.

### Osvežavanje istorije (nije neophodno)

Aplikacija sama dopunjava nove podatke. Istorija u `public/data` se pravi skriptama:

| Komanda | Šta radi |
|---|---|
| `npm run markets` | Zlato (NBP i Svetska banka), srebro (Bitfinex), S&P 500 mesečno (Shiller) i DXY (ECB) |
| `npm run history` | BTC istorija sa Bitfinex-a (2013–2017) |
| `npm run vendor` | Kopira Lightweight Charts iz `node_modules` u `public/vendor` (posle nadogradnje biblioteke) |

Posle izmene ponovo objavi aplikaciju: `npm run deploy`, ili push u repozitorijum ako je kopija napravljena dugmetom.

### Struktura

| Putanja | Sadržaj |
|---|---|
| `public/` | Aplikacija: `index.html`, `app.css`, `js/`, `vendor/` |
| `public/js/` | `chart.js` (grafikon), `data.js` (izvori cena), `drawings.js` (elementi), `interaction.js` (miš i dodir), `ui.js` (meniji, dijalozi i prečice) |
| `public/data/` | Statična istorija cena |
| `src/worker.js` | Server: nalozi, čuvanje crteža i podešavanja u D1 bazi, FRED za S&P 500 |
| `scripts/` | Skripte za preuzimanje istorije cena |
| `public/_headers` | Bezbednosna zaglavlja (dozvoljeni izvori cena) |
| `wrangler.jsonc` | Cloudflare podešavanja: Worker, baza i ograničenja |

## Licenca

MIT, vidi fajl `LICENSE`.

Grafikon koristi biblioteku [Lightweight Charts](https://github.com/tradingview/lightweight-charts) (Apache 2.0, © TradingView, Inc.). Zato je u uglu grafikona njihov logo. Ciklus Chart nije povezan sa TradingView-om.

Cene pripadaju svojim izvorima i služe samo za lični prikaz. Aplikacija je alat za crtanje i praćenje grafikona, a ne finansijski savet.

---

## English

**Ciklus Chart** is a simple TradingView-style chart for cycle analysis: BTC, BTC/gold, S&P 500, silver, gold and DXY.

**Use it:** open https://ciklus-chart.ciklus-chart.workers.dev, create a free account (username or email, and a password) and start drawing. Charts start empty and only you see your drawings. Passwords cannot be recovered, so remember yours.

**Daily S&P 500 (optional):** the data is copyrighted, so everyone uses their own free key from https://fredaccount.stlouisfed.org. Enter it in Settings → Data. Without a key, S&P 500 shows monthly data only (since 1871).

**Host your own copy:** use the "Deploy to Cloudflare" button above, or `npm install`, `npx wrangler login` and `npm run deploy`. The database is created automatically. To close sign-ups, set `SIGNUPS` to `"closed"` in `wrangler.jsonc`.

**Google and GitHub sign-in (optional):** create an OAuth client, use `/api/auth/google/callback` or `/api/auth/github/callback` on your address as the redirect URL, and set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (or `GITHUB_…`) with `npx wrangler secret put`. The button appears once both are set.

**Run locally** (Node.js 22.12+): `npm install`, `npm run dev`, then open http://localhost:8787.

**Shortcuts:** the same as TradingView. Use Ctrl+/ (⌘/ on Mac) for the full list.

License: MIT. Built with TradingView Lightweight Charts (Apache 2.0). Not affiliated with TradingView. Not financial advice.
