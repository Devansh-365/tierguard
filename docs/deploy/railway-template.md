# Publishing the Railway template

Railway deploy buttons point at a template that lives in a Railway account, not at a file
in this repo. `railway.json` already tells Railway how to build and health-check the
server. Publishing the template takes about two minutes and has to happen after the repo
is public.

1. In Railway, open **Templates**, then **New Template**.
2. Add a **Postgres** database service. Keep its default name, `Postgres`.
3. Add a service from the GitHub repo `Devansh-365/tierguard`, branch `main`. Railway
   reads `railway.json` and builds the root `Dockerfile`.
4. Give that service these variables:

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
   | `TIERGUARD_HMAC_SECRET` | `${{secret(64, "abcdef0123456789")}}` |
   | `TIERGUARD_READ_KEY` | `${{secret(48)}}` |
   | `TIERGUARD_WRITE_KEY` | `${{secret(48)}}` |
   | `TIERGUARD_MODE` | `shadow` |

5. Turn on a public domain for the service (Settings, Networking).
6. Publish the template and copy its code from the URL, `railway.com/deploy/<code>`.
7. Add the button next to the others in `README.md` and
   `apps/docs/content/docs/quickstart/http-api.mdx`:

   ```md
   [![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/deploy/<code>)
   ```
