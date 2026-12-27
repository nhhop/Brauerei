// The same UI is built twice: for a board, which serves it from its SD card, and
// for BrewServer (vite --mode server). The server has the documents but no
// devices, so what reads or switches one is left out there.
export const ON_SERVER = import.meta.env.MODE === 'server';
