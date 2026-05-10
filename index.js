// run `node index.js` in the terminal

console.log(`Hello Node.js v${process.versions.node}!`);
# =========================
# OWNER COMPASS NO-FAKE-DATA FIX
# Paste this into Replit Shell from project root.
# =========================

cat > artifacts/api-server/src/services/balticRegistry.ts <<'EOF'
import { logger } from "../lib/logger";
import { searchRealBalticRegistries, getRealCompanyDetail } from "./realRegistries";

export interface RegistryCompany {
  registryId: string;
  name: string;
  country: "EE" | "LV" | "LT";
  regCode: string;
  status: string;
  address: string | null;
  founded: string | null;
  vatCode: string | null;
  dataSource?: "Real registry";
  verificationStatus?: "Verified legal company";
}

export interface RegistryCompanyDetail extends RegistryCompany {
  legalForm: string | null;
  capital: number | null;
  employees: number | null;
  board: string[];
  shareholders: string[];
  activities: string[];
  contacts: {
    phone: string | null;
    email: string | null;
    website: string | null;
  };
}

export async function searchBalticRegistry(
  query: string,
  country: "EE" | "LV" | "LT" | "ALL" = "ALL",
  limit: number = 20
): Promise<RegistryCompany[]> {
  const trimmedQuery = query.trim();

  if (!trimmedQuery) {
    return [];
  }

  try {
    const realResults = await searchRealBalticRegistries(trimmedQuery, country, limit);

    if (!realResults.companies || realResults.companies.length === 0) {
      logger.info("No real registry results found.");
      return [];
    }

    logger.info(
      `Found ${realResults.companies.length} real registry results from: ${realResults.sources.join(", ")}` 
    );

    return realResults.companies.map((company) => ({
      ...company,
      dataSource: "Real registry",
      verificationStatus: "Verified legal company",
    }));
  } catch (error) {
    logger.error({ error }, "Real Baltic registry search failed.");
    return [];
  }
}

export async function fetchBalticCompanyDetail(
  country: "EE" | "LV" | "LT",
  registryId: string
): Promise<RegistryCompanyDetail | null> {
  if (!registryId.trim()) {
    return null;
  }

  try {
    const realDetail = await getRealCompanyDetail(country, registryId);

    if (!realDetail) {
      logger.info(`No real registry detail found for ${country}-${registryId}.`);
      return null;
    }

    logger.info(`Found real registry detail for ${country}-${registryId}.`);

    return {
      ...realDetail,
      dataSource: "Real registry",
      verificationStatus: "Verified legal company",
    };
  } catch (error) {
    logger.error({ error, country, registryId }, "Real company detail fetch failed.");
    return null;
  }
}
EOF

cat > artifacts/api-server/src/routes/registry.ts <<'EOF'
import { Router } from "express";
import { searchBalticRegistry, fetchBalticCompanyDetail } from "../services/balticRegistry";
import { getRegistryStatus } from "../services/realRegistries";
import { logger } from "../lib/logger";

const router = Router();

function hasConnectedRegistryApis() {
  const status = getRegistryStatus();
  return Object.values(status).some((registry: any) => registry.available);
}

router.get("/registry/status", (_req, res) => {
  const status = getRegistryStatus();
  const connected = Object.values(status).some((registry: any) => registry.available);

  res.json({
    connected,
    message: connected
      ? "Connected to public company registry APIs."
      : "Public company registry integration not connected yet.",
    registries: status,
    rules: [
      "Only real public registry API data is allowed.",
      "No AI-generated company data.",
      "No realistic fake company data.",
      "Manual workspaces are allowed but must be labeled as owner-entered and not publicly verified.",
    ],
    note: connected
      ? "Company search will use connected public registry APIs."
      : "Configure public registry API credentials to enable real company search.",
  });
});

router.get("/registry/search", async (req, res) => {
  try {
    const { q, country = "ALL", limit = "20" } = req.query;

    if (!q || typeof q !== "string" || !q.trim()) {
      return res.status(400).json({
        success: false,
        error: "Missing or invalid query parameter.",
        message: "Please provide a company name or registration number.",
        results: [],
        count: 0,
      });
    }

    const safeCountry = String(country).toUpperCase();

    if (!["EE", "LV", "LT", "ALL"].includes(safeCountry)) {
      return res.status(400).json({
        success: false,
        error: "Invalid country.",
        message: "Country must be EE, LV, LT, or ALL.",
        results: [],
        count: 0,
      });
    }

    const connected = hasConnectedRegistryApis();

    if (!connected) {
      return res.json({
        success: false,
        query: q,
        country: safeCountry,
        results: [],
        count: 0,
        message: "Public company registry integration not connected yet.",
        note: "No fake or AI-generated company results are shown. Configure real registry API credentials to enable search.",
      });
    }

    const numericLimit = Number(limit);
    const safeLimit = Number.isFinite(numericLimit)
      ? Math.min(Math.max(numericLimit, 1), 50)
      : 20;

    const results = await searchBalticRegistry(
      q,
      safeCountry as "EE" | "LV" | "LT" | "ALL",
      safeLimit
    );

    if (results.length === 0) {
      return res.json({
        success: true,
        query: q,
        country: safeCountry,
        results: [],
        count: 0,
        message: "No results found in connected public registries.",
        note: "Try a different company name, registration number, or country.",
      });
    }

    return res.json({
      success: true,
      query: q,
      country: safeCountry,
      results,
      count: results.length,
      source: "Real public registry",
      message: "Results from connected public company registries.",
    });
  } catch (error) {
    logger.error({ error }, "Registry search failed.");

    return res.status(500).json({
      success: false,
      error: "Search failed.",
      message: "Unable to search public company registries at this time.",
      results: [],
      count: 0,
    });
  }
});

router.get("/registry/company/:country/:registryId", async (req, res) => {
  try {
    const country = req.params.country.toUpperCase();
    const { registryId } = req.params;

    if (!["EE", "LV", "LT"].includes(country)) {
      return res.status(400).json({
        success: false,
        error: "Invalid country.",
        message: "Country must be EE, LV, or LT.",
      });
    }

    const connected = hasConnectedRegistryApis();

    if (!connected) {
      return res.status(503).json({
        success: false,
        error: "Registry integration not connected.",
        message: "Public company registry integration not connected yet.",
      });
    }

    const detail = await fetchBalticCompanyDetail(country as "EE" | "LV" | "LT", registryId);

    if (!detail) {
      return res.status(404).json({
        success: false,
        error: "Company not found.",
        message: "No real public registry company found with this ID.",
      });
    }

    return res.json({
      success: true,
      company: detail,
      source: "Real public registry",
      verificationStatus: "Verified legal company",
    });
  } catch (error) {
    logger.error({ error, params: req.params }, "Company detail fetch failed.");

    return res.status(500).json({
      success: false,
      error: "Fetch failed.",
      message: "Unable to retrieve company details at this time.",
    });
  }
});

export default router;
EOF

cat > artifacts/api-server/src/routes/demo.ts <<'EOF'
import { Router } from "express";

const router = Router();

router.get("/demo/status", (_req, res) => {
  const demoMode = process.env.DEMO_MODE === "true";

  res.json({
    demoMode,
    message: demoMode
      ? "Demo mode active — sample data is visible."
      : "Demo mode inactive — only real, owner-entered, uploaded, imported, or connected data is shown.",
    disclaimer: demoMode ? "Demo data — not real company information." : null,
  });
});

router.get("/demo/businesses", (_req, res) => {
  if (process.env.DEMO_MODE !== "true") {
    return res.status(403).json({
      success: false,
      error: "Demo mode is not enabled.",
      message: "Set DEMO_MODE=true in the environment to enable demo data.",
    });
  }

  const demoBusinesses = [
    {
      id: "demo-company-a",
      name: "DEMO Company A",
      country: "DEMO",
      registryId: null,
      regCode: null,
      status: "Demo only",
      legalForm: null,
      address: null,
      founded: null,
      vatCode: null,
      capital: null,
      employees: null,
      activities: [],
      contacts: {
        phone: null,
        email: null,
        website: null,
      },
      isDemo: true,
      dataSource: "Demo data — not real company information.",
      verificationStatus: "Demo only — not publicly verified.",
      warning: "This is not a real company record.",
    },
    {
      id: "demo-company-b",
      name: "DEMO Company B",
      country: "DEMO",
      registryId: null,
      regCode: null,
      status: "Demo only",
      legalForm: null,
      address: null,
      founded: null,
      vatCode: null,
      capital: null,
      employees: null,
      activities: [],
      contacts: {
        phone: null,
        email: null,
        website: null,
      },
      isDemo: true,
      dataSource: "Demo data — not real company information.",
      verificationStatus: "Demo only — not publicly verified.",
      warning: "This is not a real company record.",
    },
    {
      id: "demo-company-c",
      name: "DEMO Company C",
      country: "DEMO",
      registryId: null,
      regCode: null,
      status: "Demo only",
      legalForm: null,
      address: null,
      founded: null,
      vatCode: null,
      capital: null,
      employees: null,
      activities: [],
      contacts: {
        phone: null,
        email: null,
        website: null,
      },
      isDemo: true,
      dataSource: "Demo data — not real company information.",
      verificationStatus: "Demo only — not publicly verified.",
      warning: "This is not a real company record.",
    },
  ];

  res.json({
    success: true,
    demoBusinesses,
    count: demoBusinesses.length,
    disclaimer: "Demo data — not real company information.",
  });
});

export default router;
EOF

python3 <<'PY'
from pathlib import Path

candidates = [
    Path("artifacts/api-server/src/index.ts"),
    Path("artifacts/api-server/src/server.ts"),
    Path("artifacts/api-server/src/app.ts"),
]

server_file = None
for path in candidates:
    if path.exists():
        text = path.read_text()
        if "express" in text and "app.use" in text:
            server_file = path
            break

if server_file:
    text = server_file.read_text()

    if 'import demoRoutes from "./routes/demo";' not in text and "from './routes/demo'" not in text:
        lines = text.splitlines()
        last_import_index = -1
        for i, line in enumerate(lines):
            if line.strip().startswith("import "):
                last_import_index = i
        if last_import_index >= 0:
            lines.insert(last_import_index + 1, 'import demoRoutes from "./routes/demo";')
            text = "\n".join(lines) + "\n"

    if 'app.use("/api", demoRoutes);' not in text and "app.use('/api', demoRoutes);" not in text:
        marker = None
        for candidate in ['app.use("/api", registryRoutes);', "app.use('/api', registryRoutes);"]:
            if candidate in text:
                marker = candidate
                break

        if marker:
            text = text.replace(marker, marker + '\napp.use("/api", demoRoutes);')
        else:
            idx = text.rfind("app.use(")
            if idx != -1:
                line_end = text.find("\n", idx)
                if line_end != -1:
                    text = text[:line_end + 1] + 'app.use("/api", demoRoutes);\n' + text[line_end + 1:]

    server_file.write_text(text)
    print(f"Updated route registration in {server_file}")
else:
    print("Could not find server file automatically. Manually add:")
    print('import demoRoutes from "./routes/demo";')
    print('app.use("/api", demoRoutes);')
PY

python3 <<'PY'
from pathlib import Path

search_file = Path("artifacts/owner-compass/src/pages/Search.tsx")

if not search_file.exists():
    print("Search.tsx not found. Skipping frontend banner update.")
    raise SystemExit

text = search_file.read_text()

old_start = "{/* Not connected banner */}"
start = text.find(old_start)

new_banner = r'''{/* Not connected banner */}
<Card className="border-amber-200 bg-amber-50">
  <CardContent className="pt-5 pb-5">
    <div className="flex items-start gap-4">
      <div className="text-3xl shrink-0">🏛</div>

      <div className="w-full">
        <div className="font-semibold text-base mb-1 text-amber-950">
          Public company registry integration not connected yet
        </div>

        <p className="text-sm text-amber-900 leading-relaxed mb-3">
          Company search will only show real results from connected public registry APIs.
          No AI-generated or realistic fake company data will be shown.
        </p>

        <div className="space-y-2 mb-4">
          {(registryStatus?.registries ?? [
            {
              country: "EE",
              name: "Äriregister — Estonian Business Registry",
              available: false,
            },
            {
              country: "LV",
              name: "Uzņēmumu reģistrs — Latvian Enterprise Register",
              available: false,
            },
            {
              country: "LT",
              name: "Juridinių asmenų registras — Lithuanian Register of Legal Entities",
              available: false,
            },
          ]).map((registry: any) => (
            <div key={registry.country} className="flex items-center gap-2 text-sm">
              <span>{countryFlag?.[registry.country] ?? "•"}</span>
              <span className="text-amber-900">{registry.name}</span>

              <Badge
                variant="outline"
                className="text-xs border-rose-300 text-rose-700 bg-white ml-auto"
              >
                Not connected
              </Badge>
            </div>
          ))}
        </div>

        <div className="rounded-md border border-amber-200 bg-white px-3 py-2 text-xs text-amber-800">
          Configure real registry API credentials to enable public company search.
          Until then, you can create an internal workspace manually, but it will be labeled
          as <strong>Owner-entered / Not publicly verified</strong>.
        </div>
      </div>
    </div>
  </CardContent>
</Card>'''

if start != -1:
    card_start = text.find("<Card", start)
    if card_start != -1:
        depth = 0
        i = card_start
        end = -1
        while i < len(text):
            if text.startswith("<Card", i):
                depth += 1
                i += 5
                continue
            if text.startswith("</Card>", i):
                depth -= 1
                i += len("</Card>")
                if depth == 0:
                    end = i
                    break
                continue
            i += 1

        if end != -1:
            text = text[:start] + new_banner + text[end:]
            search_file.write_text(text)
            print("Updated Search.tsx not-connected banner.")
        else:
            print("Could not safely locate end of banner Card. No frontend change made.")
    else:
        print("Banner marker not found. No frontend banner replacement made.")
else:
    print("Banner marker not found. No frontend banner replacement made.")
PY

python3 <<'PY'
from pathlib import Path

for path in [
    Path("artifacts/api-server/src/services/balticRegistry.ts"),
    Path("artifacts/api-server/src/routes/registry.ts"),
    Path("artifacts/api-server/src/routes/demo.ts"),
]:
    if path.exists():
        text = path.read_text()
        bad_terms = [
            "AI-generated",
            "-generated",
            "generateCompany",
            "mockResults",
            "fake company",
        ]
        found = [term for term in bad_terms if term in text]
        if found:
            print(f"Warning: {path} contains terms: {found}")
        else:
            print(f"OK: {path}")
PY

echo "DONE: No-fake-company-data fix applied."