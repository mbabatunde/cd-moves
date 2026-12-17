export type Track = {
  /** YouTube video id. */
  id: string;
  title: string;
  artist: string;
};

/** The disc's tracks, in play order. Titles and artists come from each video's YouTube listing. */
export const PLAYLIST: Track[] = [
  { id: "OZRYzH0Q0pU", title: "Show Me How", artist: "Men I Trust" },
  {
    id: "MIEDxtjNfSs",
    title: "Sicily' Box (ft. Yussef Dayes, Marco Bernardis & Rocco Palladino)",
    artist: "Venna",
  },
  { id: "DEuYzbpKxkg", title: "Chasing The Drum (A COLORS SHOW)", artist: "Yussef Dayes" },
  { id: "1JltlSJH5bY", title: "Me & U", artist: "Tems" },
  { id: "5-UCY71UzSM", title: "Tiny Desk Concert", artist: "Olivia Dean" },
  { id: "-yMOMqgwTbQ", title: "Trying Things", artist: "Odeal" },
  { id: "fYwRsJAPfec", title: "Blue Lights (A COLORS SHOW)", artist: "Jorja Smith" },
  { id: "QUSc5al8JpY", title: "Blessed (ft. Damian Marley)", artist: "Wizkid" },
  { id: "b0DU5uhoq-4", title: "Positive Vibration (1976)", artist: "Bob Marley & The Wailers" },
];

export const thumbnailUrl = (id: string) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
