# GPS gateway

A GPS device cannot talk to Kootha directly. It talks to this gateway, which runs on one small server that is always on:

    FMC130 in the van  ->  Traccar (understands the device)  ->  bridge  ->  Kootha  ->  live map

- **Traccar** is free software. Here it only translates and keeps no history.
- **bridge.mjs** sends each location to Kootha, signed with that device's own key. If the internet or Kootha is down, it keeps locations on disk for up to a day and sends them later.
- Kootha keeps a location only while a job is running.

## What you need

- A server with Docker, 1 GB of memory and a fixed address. A location in India is best.
- Port 5027 (TCP) open to the internet. Open nothing else except your own login.

## Set up the server

1. On your own computer run `node gateway/pack.mjs https://your-kootha-address > server-setup.sh`. It holds no secrets.
2. Make a server with Ubuntu 24.04. Paste the text of `server-setup.sh` into its launch script, or copy the file there and run `sudo bash server-setup.sh`.
3. In the server's firewall open TCP port 5027, and give the server a fixed (static) address.

Running a newer `server-setup.sh` later updates the gateway and keeps its devices.

## Add a device

1. In Kootha admin, open **GPS Devices** and register the device: a short code without spaces, Teltonika, FMC130-ME1 and its 15-digit IMEI.
2. Choose the vehicle and press **Connect device**. Kootha shows one line, once.
3. On the server run `sudo kootha-add-device` and paste that line. The gateway notices it by itself.
4. In the Teltonika Configurator, set:
   - **GPRS**: your SIM's APN; server domain = the server's address, port 5027, protocol TCP
   - **System**: Codec 8
   - **Data acquisition, moving**: every 10 seconds, or 100 metres, or 10 degrees of turning; send every 10 seconds
   - **I/O**: Digital Input 1, priority Low, on change
   - **Security**: a password of your own

## Loudspeaker on or off

Ask the electrician who fits the device to join its **Digital Input 1** wire to the wire that carries power to the loudspeaker amplifier only when the amplifier is switched on, with a common ground and a small fuse. Kootha then shows "Loudspeaker on" on the live map and the time it was on in the job.

This shows that the amplifier has power. It does not prove that the advertisement is playing. If the wire is not joined, Kootha says nothing about the loudspeaker.

## Try it without a device

Register a test device on a test vehicle with a running test job, then run this on any computer with Node 20 or newer:

    node simulator.mjs <server address> 5027 <test IMEI> 10

A van drives a loop in Ongole on the live map for ten minutes.

## When something is wrong

`sudo kootha-log` on the server says what is happening:

| Message | What to do |
|---|---|
| a device that is not in the devices file is sending | Run `sudo kootha-add-device` with its line |
| the key was not accepted | Make a new key in admin and run `sudo kootha-add-device` again |
| Kootha is not ready to receive | Receiving is switched off on the website, or its keys are missing |
| sent 3, 0 location(s) kept | No job is running for that vehicle. This is normal |

## Limits to know

- The device sends to Traccar without encryption, and Traccar knows it only by its IMEI. Someone who knows an IMEI could send false locations for it, so do not publish IMEIs. The way from the gateway to Kootha is encrypted and needs the key.
- `/opt/kootha-gateway/config/devices.json` holds secret keys. Keep it on the server only.
