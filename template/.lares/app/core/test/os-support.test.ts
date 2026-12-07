import { describe, expect, test } from "bun:test";
import { classifyOsSupport, osSupportFinding, parseOsRelease } from "../src/index.ts";

const TODAY = "2026-12-07";
const status = (probe: Parameters<typeof classifyOsSupport>[0]) => classifyOsSupport(probe, TODAY);

describe("OS vendor security support", () => {
  test("macOS: the three newest majors are supported, older ones are not", () => {
    expect(status({ platform: "darwin", productVersion: "15.5\n" })).toEqual({
      status: "supported",
      name: "macOS 15 Sequoia",
      until: null,
    });
    expect(status({ platform: "darwin", productVersion: "26.1" }).status).toBe("supported");
    expect(status({ platform: "darwin", productVersion: "14.8.9" })).toEqual({
      status: "unsupported",
      name: "macOS 14 Sonoma",
      ended: "2026-09-14",
    });
    expect(status({ platform: "darwin", productVersion: "13.7.8" }).status).toBe("unsupported");
    expect(status({ platform: "darwin", productVersion: "10.15.7" })).toEqual({
      status: "unsupported",
      name: "macOS 10.15",
      ended: null,
    });
    expect(status({ platform: "darwin", productVersion: "28.0" }).status).toBe("unknown");
    expect(status({ platform: "darwin", productVersion: null }).status).toBe("unknown");
  });

  test("Windows: by build and edition (Home/Pro, Enterprise/Education, LTSC)", () => {
    const win = (build: number | null, edition: string | null) => status({ platform: "win32", build, edition });
    expect(win(19045, "Professional")).toEqual({ status: "unsupported", name: "Windows 10 22H2", ended: "2025-10-14" });
    expect(win(26100, "Professional")).toEqual({ status: "unsupported", name: "Windows 11 24H2", ended: "2026-10-13" });
    expect(win(26100, "Enterprise")).toEqual({ status: "supported", name: "Windows 11 24H2", until: "2027-10-12" });
    expect(win(26100, "EnterpriseS")).toEqual({
      status: "supported",
      name: "Windows 11 24H2 LTSC",
      until: "2029-10-09",
    });
    expect(win(26200, "Core").status).toBe("supported");
    expect(win(19044, "IoTEnterpriseS").status).toBe("supported");
    expect(win(10586, "Professional").status).toBe("unsupported");
    expect(win(30000, "Professional").status).toBe("unknown");
    expect(win(null, null).status).toBe("unknown");
  });

  test("Linux: Ubuntu, Debian (including Debian LTS) and Fedora from os-release; others unknown", () => {
    const linux = (text: string) => status({ platform: "linux", osRelease: text });
    expect(linux('NAME="Ubuntu"\nID=ubuntu\nVERSION_ID="22.04"\n')).toEqual({
      status: "supported",
      name: "Ubuntu 22.04",
      until: "2027-06-01",
    });
    expect(linux('ID=ubuntu\nVERSION_ID="25.10"').status).toBe("unsupported");
    expect(linux('ID=debian\nVERSION_ID="12"').status).toBe("supported");
    expect(linux("ID=fedora\nVERSION_ID=43").status).toBe("unsupported");
    expect(linux("ID=fedora\nVERSION_ID=44").status).toBe("supported");
    expect(linux("ID=arch\nBUILD_ID=rolling")).toEqual({ status: "unknown", name: "arch" });
    expect(status({ platform: "linux", osRelease: null }).status).toBe("unknown");
    expect(parseOsRelease("ID='debian'\n# comment\nVERSION_ID=\"13\"")).toEqual({ ID: "debian", VERSION_ID: "13" });
  });

  test("an unsupported OS is a warning, like FDE off; supported and unknown give no finding", () => {
    const finding = osSupportFinding(status({ platform: "darwin", productVersion: "13.7" }));
    expect(finding?.code).toBe("safety.os-unsupported");
    expect(finding?.severity).toBe("warning");
    expect(finding?.message).toContain("macOS 13 Ventura stopped receiving security updates on 2025-09-15");
    expect(osSupportFinding(status({ platform: "darwin", productVersion: "15.5" }))).toBeNull();
    expect(osSupportFinding(status({ platform: "linux", osRelease: "ID=arch" }))).toBeNull();
  });

  test("the date decides: a supported version becomes unsupported after its end date", () => {
    const probe = { platform: "linux" as const, osRelease: "ID=ubuntu\nVERSION_ID=24.04" };
    expect(classifyOsSupport(probe, "2029-05-31").status).toBe("unsupported");
    expect(classifyOsSupport(probe, "2029-05-30").status).toBe("supported");
  });
});
