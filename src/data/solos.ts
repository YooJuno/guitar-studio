export const rockSolos = [
  {
    title: "Comfortably Numb",
    artist: "Pink Floyd · David Gilmour",
    url: "https://www.songsterr.com/a/wsa/pink-floyd-comfortably-numb-tab-s271",
  },
  {
    title: "Hotel California",
    artist: "Eagles · Don Felder / Joe Walsh",
    url: "https://www.songsterr.com/a/wsa/eagles-eagles-hotel-california-tab-s3901290",
  },
  {
    title: "Stairway to Heaven",
    artist: "Led Zeppelin · Jimmy Page",
    url: "https://www.songsterr.com/a/wsa/led-zeppelin-stairway-to-heaven-guitar-solo-tab-s393733",
  },
  {
    title: "Sultans of Swing",
    artist: "Dire Straits · Mark Knopfler",
    url: "https://www.songsterr.com/a/wsa/dire-straits-sultans-of-swing-tab-s30084",
  },
  {
    title: "Sweet Child o’ Mine",
    artist: "Guns N’ Roses · Slash",
    url: "https://www.songsterr.com/a/wsa/guns-n-roses-sweet-child-o-mine-tab-s23",
  },
  {
    title: "November Rain",
    artist: "Guns N’ Roses · Slash",
    url: "https://www.songsterr.com/a/wsa/guns-n-roses-november-rain-tab-s702811",
  },
];

interface TabNote {
  string: number;
  fret: number;
  tied: boolean;
}
interface TabBeat {
  duration: number;
  dotted?: boolean;
  notes: TabNote[];
}
export interface GuitarTab {
  meter: string;
  measures: TabBeat[][];
}

export const classicalSolos = [
  {
    id: "spanish-romance",
    title: "Romance de Amor",
    artist: "작자 미상",
    source: "https://tabcraft.org/examples/spanish-romance/",
    edition: "Jeff Covey · Mutopia Project",
    license: "2.5",
    load: () => import("./solo-tabs/spanish-romance.json"),
  },
  {
    id: "adelita",
    title: "Adelita",
    artist: "Francisco Tárrega",
    source: "https://tabcraft.org/examples/adelita/",
    edition: "Stewart Holmes · Mutopia Project",
    license: "2.5",
    load: () => import("./solo-tabs/adelita.json"),
  },
  {
    id: "sor-op35-22",
    title: "Study in B Minor, Op. 35 No. 22",
    artist: "Fernando Sor",
    source: "https://tabcraft.org/examples/sor-op35-22/",
    edition: "Glen Larsen · Mutopia Project",
    license: "3.0",
    load: () => import("./solo-tabs/sor-op35-22.json"),
  },
];
