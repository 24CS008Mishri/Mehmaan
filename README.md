# Mehmaan

Mehmaan is a voice-first front desk for Indian budget hotels, built for India Runs on Voice. It uses the Hotel Operations dashboard stylesheet and its browser-based MuJoCo robot.

## Run locally

Use Node.js 22.18 or newer. From the `mehmaan` directory, run:

```sh
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The front desk opens without environment variables or API keys. The dev and build commands copy the MuJoCo WASM assets from the installed npm package.

For a production build, run `npm run build` followed by `npm start`.

