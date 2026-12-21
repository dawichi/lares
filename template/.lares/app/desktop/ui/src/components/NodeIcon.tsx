/** The icon of a sidebar item or a group page card: a built-in page's own icon, or an area icon tinted with its colour. */
import BookOpen from "lucide-react/icons/book-open";
import CalendarDays from "lucide-react/icons/calendar-days";
import ChartColumn from "lucide-react/icons/chart-column";
import Database from "lucide-react/icons/database";
import FolderOpen from "lucide-react/icons/folder-open";
import History from "lucide-react/icons/history";
import PiggyBank from "lucide-react/icons/piggy-bank";
import Settings from "lucide-react/icons/settings";
import Sun from "lucide-react/icons/sun";
import TriangleAlert from "lucide-react/icons/triangle-alert";
import type { ComponentType, SVGProps } from "react";
import type { IconPage, NodeIcon } from "../lib/sidebar-model.ts";
import { AreaIcon } from "./AreaIcon.tsx";

export const ICON = { "aria-hidden": true, strokeWidth: 1.75 } as const;

type PageIcon = ComponentType<SVGProps<SVGSVGElement> & { size?: number; strokeWidth?: number }>;

const PAGE_ICONS: Readonly<Record<IconPage, PageIcon>> = {
  daily: Sun,
  agenda: CalendarDays,
  views: ChartColumn,
  areas: FolderOpen,
  budget: PiggyBank,
  knowledge: BookOpen,
  data: Database,
  issues: TriangleAlert,
  changes: History,
  settings: Settings,
};

/** A page's built-in icon, or an area icon (own or overridden) tinted with the area's colour. */
export function NodeIconView(props: { readonly icon: NodeIcon; readonly size: number }) {
  const { icon } = props;
  if (icon.kind === "named") return <AreaIcon icon={icon.name} color={icon.color} size={props.size} />;
  const Icon = PAGE_ICONS[icon.page];
  return <Icon {...ICON} size={props.size} />;
}
