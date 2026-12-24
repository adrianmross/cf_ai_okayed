import type { Look } from "@okayed/engine";
import {
  AlarmClockIcon, AnchorIcon, ArchiveIcon, BanknoteIcon, BellIcon, BikeIcon, BookOpenIcon, BotIcon, BriefcaseIcon, BugIcon, CalendarIcon, CameraIcon, CarIcon, CloudIcon, CodeIcon, CoffeeIcon,
  CreditCardIcon, CrownIcon, DatabaseIcon, DogIcon, DropletIcon, FileTextIcon, FlagIcon, FlameIcon, FlaskConicalIcon, FolderIcon, GamepadIcon, GiftIcon, GitBranchIcon, GitMergeIcon, GlobeIcon, GraduationCapIcon,
  HammerIcon, HeadphonesIcon, HeartIcon, HouseIcon, KeyIcon, LeafIcon, LifeBuoyIcon, LightbulbIcon, LockIcon, MailIcon, MapIcon, MegaphoneIcon, MessageSquareTextIcon, MoonIcon, MusicIcon, PackageIcon,
  PaletteIcon, PlaneIcon, PuzzleIcon, ReceiptIcon, RocketIcon, ServerIcon, ShieldIcon, ShoppingCartIcon, SparklesIcon, StarIcon, StoreIcon, SunIcon, TerminalIcon, TicketIcon, TrainFrontIcon, TreesIcon,
  TruckIcon, UmbrellaIcon, UsersIcon, UtensilsIcon, WalletIcon, WrenchIcon, ZapIcon, type LucideIcon,
} from "lucide-react";
import { actionMeta, type TileTone } from "./actions";

/** The ten colours a rule can have, in the picker's order. Seven are the actions' own. */
export const LOOK_COLORS: Record<string, TileTone> = {
  slate: "read",
  sky: "comment",
  cobalt: "policy",
  violet: "merge",
  pink: "pink",
  coral: "spend",
  amber: "amber",
  green: "green",
  teal: "deploy",
  grey: "any",
};

/** The icons a rule can have, each with the words people would search for it by. A rule stores the name. */
export const LOOK_ICONS: Record<string, { icon: LucideIcon; words: string }> = {
  card: { icon: CreditCardIcon, words: "credit pay payment money spend" },
  coffee: { icon: CoffeeIcon, words: "cup drink treat cafe break" },
  cart: { icon: ShoppingCartIcon, words: "shopping buy groceries store" },
  food: { icon: UtensilsIcon, words: "eat lunch dinner restaurant" },
  gift: { icon: GiftIcon, words: "present birthday" },
  ticket: { icon: TicketIcon, words: "event show movie concert" },
  receipt: { icon: ReceiptIcon, words: "bill invoice expense" },
  wallet: { icon: WalletIcon, words: "money budget allowance" },
  cash: { icon: BanknoteIcon, words: "money bank bill" },
  store: { icon: StoreIcon, words: "shop market" },
  plane: { icon: PlaneIcon, words: "travel flight trip" },
  car: { icon: CarIcon, words: "ride taxi drive" },
  train: { icon: TrainFrontIcon, words: "travel commute" },
  bike: { icon: BikeIcon, words: "ride cycle" },
  truck: { icon: TruckIcon, words: "delivery shipping" },
  package: { icon: PackageIcon, words: "box delivery dependency library" },
  rocket: { icon: RocketIcon, words: "deploy launch ship release" },
  merge: { icon: GitMergeIcon, words: "git pull request pr code" },
  branch: { icon: GitBranchIcon, words: "git code feature" },
  code: { icon: CodeIcon, words: "develop program" },
  terminal: { icon: TerminalIcon, words: "shell command console" },
  bug: { icon: BugIcon, words: "fix issue error dependabot" },
  bot: { icon: BotIcon, words: "robot agent automation" },
  server: { icon: ServerIcon, words: "host machine" },
  database: { icon: DatabaseIcon, words: "data storage" },
  cloud: { icon: CloudIcon, words: "hosting weather" },
  globe: { icon: GlobeIcon, words: "web site world internet" },
  flask: { icon: FlaskConicalIcon, words: "test experiment lab staging" },
  wrench: { icon: WrenchIcon, words: "fix tool maintenance settings" },
  hammer: { icon: HammerIcon, words: "build tool" },
  puzzle: { icon: PuzzleIcon, words: "plugin extension piece" },
  zap: { icon: ZapIcon, words: "fast lightning power quick" },
  shield: { icon: ShieldIcon, words: "protect security safe" },
  lock: { icon: LockIcon, words: "private secure closed" },
  key: { icon: KeyIcon, words: "secret access password" },
  bell: { icon: BellIcon, words: "notify alert remind" },
  help: { icon: LifeBuoyIcon, words: "help support emergency on call" },
  flag: { icon: FlagIcon, words: "important milestone" },
  star: { icon: StarIcon, words: "favorite favourite best" },
  heart: { icon: HeartIcon, words: "love favorite favourite health" },
  crown: { icon: CrownIcon, words: "king vip owner" },
  flame: { icon: FlameIcon, words: "fire hot urgent" },
  sparkles: { icon: SparklesIcon, words: "magic anything ai" },
  bulb: { icon: LightbulbIcon, words: "idea light" },
  calendar: { icon: CalendarIcon, words: "date day friday week schedule" },
  clock: { icon: AlarmClockIcon, words: "time hours alarm" },
  moon: { icon: MoonIcon, words: "night quiet sleep" },
  sun: { icon: SunIcon, words: "day morning weekend" },
  mail: { icon: MailIcon, words: "email letter message" },
  chat: { icon: MessageSquareTextIcon, words: "comment message talk" },
  megaphone: { icon: MegaphoneIcon, words: "announce marketing post" },
  book: { icon: BookOpenIcon, words: "read docs learn" },
  file: { icon: FileTextIcon, words: "document text page" },
  folder: { icon: FolderIcon, words: "files project" },
  archive: { icon: ArchiveIcon, words: "box store old" },
  briefcase: { icon: BriefcaseIcon, words: "work job business" },
  people: { icon: UsersIcon, words: "team group family friends" },
  school: { icon: GraduationCapIcon, words: "study learn class" },
  home: { icon: HouseIcon, words: "house family" },
  dog: { icon: DogIcon, words: "pet animal" },
  leaf: { icon: LeafIcon, words: "nature plant green" },
  trees: { icon: TreesIcon, words: "nature outdoors park" },
  drop: { icon: DropletIcon, words: "water" },
  umbrella: { icon: UmbrellaIcon, words: "rain insurance" },
  map: { icon: MapIcon, words: "travel place" },
  anchor: { icon: AnchorIcon, words: "sea boat stay" },
  camera: { icon: CameraIcon, words: "photo picture" },
  music: { icon: MusicIcon, words: "song audio" },
  headphones: { icon: HeadphonesIcon, words: "audio listen podcast" },
  game: { icon: GamepadIcon, words: "play fun" },
  palette: { icon: PaletteIcon, words: "art design color colour" },
};

/** What a rule's tile shows: its own colour and icon where it has them, and its action's for the rest. */
export function lookOf(act: string, look?: Look): { icon: LucideIcon; tone: TileTone } {
  const meta = actionMeta(act);
  const own = <T,>(set: Record<string, T>, name?: string) => (name !== undefined && Object.hasOwn(set, name) ? set[name] : undefined);
  return { icon: own(LOOK_ICONS, look?.icon)?.icon ?? meta.icon, tone: own(LOOK_COLORS, look?.color) ?? meta.tone };
}

/** Icons whose name or words start with every word typed. */
export function searchIcons(q: string): string[] {
  const typed = q.toLowerCase().split(/\s+/).filter(Boolean);
  return Object.entries(LOOK_ICONS)
    .filter(([name, { words }]) => typed.every((t) => `${name} ${words}`.split(" ").some((w) => w.startsWith(t))))
    .map(([name]) => name);
}
