THE IDIOTS CHAT - admin update

FILES (upload ALL of them to your GitHub repo, loose, no folders):
  server.js, extras.js, chess.js, package.json, index.html, README.txt

RENDER SETTINGS
  Build Command: npm install      Start Command: npm start

ENVIRONMENT VARIABLES (Render > your service > Environment)
  ADMIN_PASSWORD         required. Your password for KurtBustMaster. Never put it in GitHub.
  UPSTASH_REDIS_REST_URL     saves accounts + chat forever
  UPSTASH_REDIS_REST_TOKEN   (both Upstash values, see the guide)
  ADMIN_RESET            optional. Set to 1 and redeploy if you lose your phone: the next
                         admin login trusts that device. Remove it afterwards.
  DISCORD_WEBHOOK        optional. Pings your phone via Discord for sign-ups and admin-login attempts.

ADMIN
  Log in with the name KurtBustMaster and your ADMIN_PASSWORD.
  The first device that logs in is trusted automatically.
  Tap the shield icon at the top right for the admin panel.
