# Scacchi 2D online

Gioco di scacchi per browser, autonomo e indipendente da altri programmi del workspace. Le regole e la validazione delle mosse sono gestite dal server Python.

## Avvio su Windows

Dalla cartella principale del progetto, crea un ambiente Python dedicato dentro `scacchi` e installa solo le dipendenze del gioco:

```powershell
python -m venv scacchi\.venv
scacchi\.venv\Scripts\Activate.ps1
pip install -r scacchi\requirements_scacchi.txt
python -m scacchi.chess_app
```

Apri `http://localhost:5000` nel browser. Per una partita sulla stessa rete locale, l’avversario può collegarsi all’indirizzo IP del computer che esegue il server, sulla porta `5000`.

## Modalità

- **Contro il bot:** cinque livelli, dal Principiante all’Esperto.
- **Online:** cerca un giocatore connesso per nome e invitalo con un codice stanza personalizzato (1–8 lettere o numeri); l’avversario può accettare l’invito o entrare inserendo il codice.
- **Nome giocatore:** scelto al primo accesso e ricordato nel browser; l’interfaccia non offre più la possibilità di cambiarlo.

Per giocare su Internet, pubblica il server su un hosting raggiungibile e compatibile con WebSocket. Le stanze sono conservate in memoria e vengono azzerate al riavvio del server.

## Pubblicazione su Internet con Render

La configurazione Render è inclusa in `render.yaml` e usa Gunicorn con WebSocket attivi e un solo processo, necessario perché le stanze e i giocatori online sono conservati in memoria.

1. Crea un repository GitHub per questo progetto e carica i file; `.gitignore` esclude l’ambiente virtuale e i file temporanei.
2. Crea un account Render, scegli **New → Blueprint**, collega il repository e avvia il deploy. Render leggerà `render.yaml` e fornirà un indirizzo `onrender.com`.
3. Dopo aver registrato un dominio valido che controlli, aggiungilo nelle impostazioni del servizio Render (**Settings → Custom Domains**) e configura presso il registrar i record DNS indicati da Render.

Il piano gratuito può sospendere il servizio dopo un periodo di inattività; in tal caso, il primo accesso successivo può richiedere un po’ di tempo. Ogni riavvio o deploy azzera le partite e la lista dei giocatori connessi.