/**
 * An area's own icon, tinted with its colour (`icon` and `color` in its `status.md`). Decorative: the area's name
 * is always printed beside it, so the SVG is hidden from assistive technology. With no icon (or an unknown one)
 * it renders nothing, so rows and headers keep their spacing. The tint is the icon only; text keeps its colour.
 * Every icon is imported by name so the bundle holds just these (no icon-name lookup of the whole library).
 */
import Baby from "lucide-react/icons/baby";
import Bike from "lucide-react/icons/bike";
import BookOpen from "lucide-react/icons/book-open";
import Briefcase from "lucide-react/icons/briefcase";
import Building2 from "lucide-react/icons/building-2";
import Calendar from "lucide-react/icons/calendar";
import Camera from "lucide-react/icons/camera";
import Car from "lucide-react/icons/car";
import Clock from "lucide-react/icons/clock";
import Code from "lucide-react/icons/code";
import Coffee from "lucide-react/icons/coffee";
import Dumbbell from "lucide-react/icons/dumbbell";
import FileText from "lucide-react/icons/file-text";
import Folder from "lucide-react/icons/folder";
import FolderKanban from "lucide-react/icons/folder-kanban";
import Gamepad2 from "lucide-react/icons/gamepad-2";
import Gift from "lucide-react/icons/gift";
import Globe from "lucide-react/icons/globe";
import GraduationCap from "lucide-react/icons/graduation-cap";
import HeartPulse from "lucide-react/icons/heart-pulse";
import House from "lucide-react/icons/house";
import Landmark from "lucide-react/icons/landmark";
import Languages from "lucide-react/icons/languages";
import Laptop from "lucide-react/icons/laptop";
import Lightbulb from "lucide-react/icons/lightbulb";
import MapPin from "lucide-react/icons/map-pin";
import Monitor from "lucide-react/icons/monitor";
import Mountain from "lucide-react/icons/mountain";
import Music from "lucide-react/icons/music";
import NotebookPen from "lucide-react/icons/notebook-pen";
import Palette from "lucide-react/icons/palette";
import PawPrint from "lucide-react/icons/paw-print";
import PiggyBank from "lucide-react/icons/piggy-bank";
import Plane from "lucide-react/icons/plane";
import Receipt from "lucide-react/icons/receipt";
import ShoppingCart from "lucide-react/icons/shopping-cart";
import Sprout from "lucide-react/icons/sprout";
import Star from "lucide-react/icons/star";
import Target from "lucide-react/icons/target";
import Trees from "lucide-react/icons/trees";
import Trophy from "lucide-react/icons/trophy";
import Users from "lucide-react/icons/users";
import Utensils from "lucide-react/icons/utensils";
import Wallet from "lucide-react/icons/wallet";
import Wrench from "lucide-react/icons/wrench";
import type { ComponentType, SVGProps } from "react";
import { type AreaIconName, areaIconName, areaTone } from "../lib/area-icon.ts";
import { cn } from "../lib/utils.ts";

type IconComponent = ComponentType<SVGProps<SVGSVGElement> & { size?: number; strokeWidth?: number }>;

const COMPONENTS: Readonly<Record<AreaIconName, IconComponent>> = {
  briefcase: Briefcase,
  wallet: Wallet,
  "piggy-bank": PiggyBank,
  house: House,
  car: Car,
  "gamepad-2": Gamepad2,
  "book-open": BookOpen,
  "notebook-pen": NotebookPen,
  "folder-kanban": FolderKanban,
  "heart-pulse": HeartPulse,
  dumbbell: Dumbbell,
  "graduation-cap": GraduationCap,
  plane: Plane,
  users: Users,
  baby: Baby,
  "paw-print": PawPrint,
  utensils: Utensils,
  music: Music,
  camera: Camera,
  code: Code,
  landmark: Landmark,
  "shopping-cart": ShoppingCart,
  sprout: Sprout,
  palette: Palette,
  bike: Bike,
  laptop: Laptop,
  monitor: Monitor,
  globe: Globe,
  "map-pin": MapPin,
  calendar: Calendar,
  clock: Clock,
  "file-text": FileText,
  receipt: Receipt,
  folder: Folder,
  star: Star,
  target: Target,
  trophy: Trophy,
  mountain: Mountain,
  coffee: Coffee,
  gift: Gift,
  wrench: Wrench,
  lightbulb: Lightbulb,
  "building-2": Building2,
  languages: Languages,
  trees: Trees,
};

export function AreaIcon(props: {
  readonly icon?: unknown;
  readonly color?: unknown;
  readonly size?: number;
  readonly className?: string;
}) {
  const name = areaIconName(props.icon);
  if (name === undefined) return null;
  const Icon = COMPONENTS[name];
  const tone = areaTone(props.color);
  return (
    <Icon
      aria-hidden="true"
      focusable="false"
      size={props.size ?? 16}
      strokeWidth={1.75}
      data-area-icon={name}
      {...(tone !== undefined ? { "data-area-color": tone } : {})}
      className={cn("shrink-0", props.className)}
    />
  );
}

/** Keep the icon out of balanced line breaking when WebKit reuses the heading on navigation. */
export function AreaTitle(props: { readonly icon?: unknown; readonly color?: unknown; readonly title: string }) {
  return (
    <span className="flex items-start gap-2.5">
      <AreaIcon icon={props.icon} color={props.color} size={24} className="h-[1lh]" />
      <span className="min-w-0 wrap-anywhere">{props.title}</span>
    </span>
  );
}
