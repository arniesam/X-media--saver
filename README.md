# X Media Saver

A phone-friendly website (installable to the Home Screen) that takes an x.com post link and saves its images, videos/GIFs and linked PDFs, or merges the images into one PDF. Personal use only.

## Run locally
    npm install
    npm start        # http://localhost:8787
    npm test

## Deploy (Render, free tier)
New Web Service from this repo. `render.yaml` and `Dockerfile` are picked up automatically.
Then open the URL on your phone and Add to Home Screen.

## Notes
- Uses X's unofficial public embed endpoint. If X changes it, only `src/fetchTweet.ts` needs patching.
- Private, deleted or restricted posts can't be loaded.
- `/file` only proxies X media hosts and `.pdf` links.
