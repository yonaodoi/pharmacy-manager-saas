# Nayotec Solutions website

A small static marketing site for Nayotec Solutions and Pharmacy Manager.

## Preview locally

Open `website/index.html` in a browser, or serve the folder:

```sh
npx serve website
```

## Deploy on Render

1. In Render, create a **Static Site** from this repository.
2. Set **Root Directory** to `website`.
3. Leave the build command empty and set the publish directory to `.`.
4. Add `nayotecsolutions.com` (and `www`) as custom domains.
5. In Namecheap, point the domain to the static site using the DNS records Render gives you.

The hosted Pharmacy Manager app is served at `app.nayotecsolutions.com` (with `pharmacy-manager.nayotecsolutions.com` kept as an alias). The public requirement form (URS) is `https://app.nayotecsolutions.com/urs`.
