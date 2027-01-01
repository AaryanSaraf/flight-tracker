# Measurements

An optimisation stays only if it has a before and an after here. Measured on the development Mac.

## Size of one world update

One real OpenSky snapshot from 2027-01-01, 5,011 aircraft.

| What is sent | Size |
| --- | --- |
| OpenSky's JSON for the same aircraft | 652 KB, or 184 KB with gzip |
| Our format, 16 bytes per aircraft | 80.2 KB |
| Our format with brotli level 4 | **63.6 KB** |

Ways to compress our format, done once per version and shared by every viewer:

| Method | Size | Time |
| --- | --- | --- |
| gzip 6 | 67.6 KB | 1.9 ms |
| **brotli 4** | 63.6 KB | 1.4 ms |
| brotli 9 | 63.7 KB | 2.6 ms |
| brotli 11 | 59.7 KB | 344 ms, during which the API answers nobody |
