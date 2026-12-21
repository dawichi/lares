/**
 * A workspace group's page (v0.5.1, spec/sidebar.md "Group pages"): every group of `dashboard.sidebar.workspace` that
 * shows something has one at `#/groups/<slug>`, with no setting of its own. It lists only the group's own places,
 * in the order written: an area as the same card the Areas page uses, any other place (a tab, a view, Budget, ...) as
 * a card of the same style, each with the icon, colour and label its pin gives it in the sidebar and a line saying
 * where it comes from. The page reads the manifest only; the Areas page still lists every area.
 */
import type { VaultPath, VaultSnapshot } from "@lares/core";
import FolderOpen from "lucide-react/icons/folder-open";
import { useMemo } from "react";
import { AreaIcon } from "../components/AreaIcon.tsx";
import { Empty, PageHeader } from "../components/common.tsx";
import { NodeIconView } from "../components/NodeIcon.tsx";
import { Card, CardContent } from "../components/ui/card.tsx";
import { routeLabel } from "../lib/route-label.ts";
import { type GroupMember, groupPages } from "../lib/sidebar-model.ts";
import { humanize } from "../lib/vault-links.ts";
import { areas } from "../lib/vault-model.ts";
import { href } from "../router.ts";
import { AreaCard } from "./Areas.tsx";

/** A place that is not an area: a tab, a view, Budget or another page. */
function PlaceCard(props: { readonly member: GroupMember }) {
  const { member } = props;
  return (
    <a
      href={href(member.to)}
      className="group block h-full rounded-xl outline-none focus-visible:outline-2"
      data-group-place={member.kind}
    >
      <Card className="transition-quick flex h-full flex-col group-hover:border-primary/40 group-hover:shadow-sm">
        <CardContent className="flex flex-1 flex-col gap-2 pt-4">
          <h2 className="flex min-w-0 items-center gap-2 font-semibold group-hover:text-primary">
            <NodeIconView icon={member.icon} size={18} />
            <span className="min-w-0">{member.label}</span>
          </h2>
          <p className="text-[0.8125rem] leading-relaxed text-muted-foreground" data-member-origin="">
            {member.origin}
          </p>
        </CardContent>
      </Card>
    </a>
  );
}

export function GroupPage(props: {
  readonly snapshot: VaultSnapshot;
  readonly files: ReadonlyMap<VaultPath, string>;
  readonly slug: string;
}) {
  const { snapshot, files, slug } = props;
  const pages = useMemo(
    () =>
      groupPages({
        snapshot,
        areas: areas(snapshot, files),
        ledger: snapshot.modules.has("finance-ledger"),
        labelOf: (to) => routeLabel(to, { snapshot, files, links: [] }),
      }),
    [snapshot, files],
  );
  // A group that shares its address with an earlier one has no page: the address belongs to the first.
  const page = pages.find((p) => p.owner && p.slug === slug);
  if (page === undefined) {
    return (
      <>
        <PageHeader back={{ href: href({ view: "areas" }), label: "Back to Areas" }} title={humanize(slug)} />
        <Empty icon={<FolderOpen />} title="No such group">
          Your sidebar has no group with the address <code className="font-mono">groups/{slug}</code>. A group's address
          comes from its name, so renaming or removing the group changes or removes it.
        </Empty>
      </>
    );
  }
  return (
    <>
      <PageHeader
        title={
          <>
            <AreaIcon icon={page.icon} size={24} className="mr-2.5 inline-block align-[-0.12em]" />
            {page.label}
          </>
        }
        description={`${page.members.length} ${page.members.length === 1 ? "place" : "places"} in this group`}
      />
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-group-cards={page.slug}>
        {page.members.map((member) => (
          <li key={member.key} data-group-member={href(member.to)}>
            {member.kind === "area" && member.area !== undefined ? (
              <AreaCard area={member.area} title={member.label} />
            ) : (
              <PlaceCard member={member} />
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
