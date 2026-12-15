import 'dotenv/config';
import crypto from 'node:crypto';
import { Pool } from 'pg';

function hashLookup(value: string): string {
  return crypto.createHash('sha256').update(value.trim().toLowerCase()).digest('hex');
}

function encryptDemo(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64');
}

function maskIdentity(type: 'PHONE' | 'EMAIL', value: string): string {
  if (type === 'PHONE') {
    return value.slice(0, 4) + '****' + value.slice(-2);
  }
  const [local, domain] = value.split('@');
  return `${local.slice(0, 2)}***@${domain}`;
}

export const DEMO_IDS = {
  // Users
  adminUser: '10000000-0000-4000-8000-000000000001',
  employer1User: '10000000-0000-4000-8000-000000000002',
  employer2User: '10000000-0000-4000-8000-000000000003',
  employer3User: '10000000-0000-4000-8000-000000000004',
  agencyUser: '10000000-0000-4000-8000-000000000005',
  candidate1User: '10000000-0000-4000-8000-000000000010',
  candidate2User: '10000000-0000-4000-8000-000000000011',
  // Cities
  cityBengaluru: '20000000-0000-4000-8000-000000000001',
  cityDelhi: '20000000-0000-4000-8000-000000000002',
  cityMumbai: '20000000-0000-4000-8000-000000000003',
  // Localities
  locKoramangala: '21000000-0000-4000-8000-000000000001',
  locIndiranagar: '21000000-0000-4000-8000-000000000002',
  locWhitefield: '21000000-0000-4000-8000-000000000003',
  locHsr: '21000000-0000-4000-8000-000000000004',
  locNoida62: '21000000-0000-4000-8000-000000000005',
  locAndheri: '21000000-0000-4000-8000-000000000006',
  // Families & Roles
  famFrontline: '30000000-0000-4000-8000-000000000001',
  famSkilled: '30000000-0000-4000-8000-000000000002',
  famTech: '30000000-0000-4000-8000-000000000003',
  roleTelecaller: '31000000-0000-4000-8000-000000000001',
  roleDelivery: '31000000-0000-4000-8000-000000000002',
  roleWarehouse: '31000000-0000-4000-8000-000000000003',
  roleRetailSales: '31000000-0000-4000-8000-000000000004',
  roleElectrician: '31000000-0000-4000-8000-000000000005',
  roleSoftwareEng: '31000000-0000-4000-8000-000000000006',
  // Skills
  skillHindiComm: '32000000-0000-4000-8000-000000000001',
  skillEnglishComm: '32000000-0000-4000-8000-000000000002',
  skillCrmCalling: '32000000-0000-4000-8000-000000000003',
  skillTwoWheeler: '32000000-0000-4000-8000-000000000004',
  skillInventory: '32000000-0000-4000-8000-000000000005',
  skillTypeScript: '32000000-0000-4000-8000-000000000006',
  skillPostgres: '32000000-0000-4000-8000-000000000007',
  // Orgs
  orgMetroKart: '40000000-0000-4000-8000-000000000001',
  orgBharatFin: '40000000-0000-4000-8000-000000000002',
  orgFreshBites: '40000000-0000-4000-8000-000000000003',
  orgTalentBridge: '40000000-0000-4000-8000-000000000004',
  // Branches
  branchMetroKoramangala: '41000000-0000-4000-8000-000000000001',
  branchMetroWhitefield: '41000000-0000-4000-8000-000000000002',
  branchBharatHsr: '41000000-0000-4000-8000-000000000003',
  branchFreshIndiranagar: '41000000-0000-4000-8000-000000000004',
  // Jobs
  jobTelecaller: '50000000-0000-4000-8000-000000000001',
  jobWarehouse: '50000000-0000-4000-8000-000000000002',
  jobSoftwareEng: '50000000-0000-4000-8000-000000000003',
  jobExpiredDemo: '50000000-0000-4000-8000-000000000004',
  // Job versions
  jobVerTelecaller: '51000000-0000-4000-8000-000000000001',
  jobVerWarehouse: '51000000-0000-4000-8000-000000000002',
  jobVerSoftwareEng: '51000000-0000-4000-8000-000000000003',
  jobVerExpiredDemo: '51000000-0000-4000-8000-000000000004',
  // Plans
  planStarter: '60000000-0000-4000-8000-000000000001',
  planGrowth: '60000000-0000-4000-8000-000000000002',
  planEnterprise: '60000000-0000-4000-8000-000000000003',
  planVerStarter: '61000000-0000-4000-8000-000000000001',
  planVerGrowth: '61000000-0000-4000-8000-000000000002',
  planVerEnterprise: '61000000-0000-4000-8000-000000000003',
};

async function seed() {
  const databaseUrl = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/job_portal';
  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // 1. Policy versions & Languages
    await client.query(`
      INSERT INTO policy_versions (id, purpose, version, text_url, effective_at)
      VALUES
        ('70000000-0000-4000-8000-000000000001', 'PRIVACY_POLICY', '1.0', '/privacy', NOW()),
        ('70000000-0000-4000-8000-000000000002', 'TERMS_OF_SERVICE', '1.0', '/terms', NOW()),
        ('70000000-0000-4000-8000-000000000003', 'OUTREACH_CONSENT', '1.0', '/privacy#outreach', NOW())
      ON CONFLICT (purpose, version) DO NOTHING;
    `);

    await client.query(`
      INSERT INTO languages (code, label, label_hi) VALUES
        ('en', 'English', 'अंग्रेज़ी'),
        ('hi', 'Hindi', 'हिंदी'),
        ('kn', 'Kannada', 'कन्नड़'),
        ('ta', 'Tamil', 'तमिल'),
        ('mr', 'Marathi', 'मराठी')
      ON CONFLICT (code) DO NOTHING;
    `);

    // 2. Cities & Localities
    await client.query(`
      INSERT INTO cities (id, country_code, state_code, name, name_hi, slug) VALUES
        ('${DEMO_IDS.cityBengaluru}', 'IN', 'KA', 'Bengaluru', 'बेंगलुरु', 'bengaluru'),
        ('${DEMO_IDS.cityDelhi}', 'IN', 'DL', 'Delhi NCR', 'दिल्ली एनसीआर', 'delhi-ncr'),
        ('${DEMO_IDS.cityMumbai}', 'IN', 'MH', 'Mumbai', 'मुंबई', 'mumbai')
      ON CONFLICT (id) DO NOTHING;
    `);

    await client.query(`
      INSERT INTO localities (id, city_id, name, name_hi, slug, latitude, longitude, aliases) VALUES
        ('${DEMO_IDS.locKoramangala}', '${DEMO_IDS.cityBengaluru}', 'Koramangala', 'कोरमंगला', 'koramangala', 12.9352, 77.6245, ARRAY['koramangala', 'kormangala', 'कोरमंगला']),
        ('${DEMO_IDS.locIndiranagar}', '${DEMO_IDS.cityBengaluru}', 'Indiranagar', 'इंदिरानगर', 'indiranagar', 12.9784, 77.6408, ARRAY['indiranagar', 'indira nagar', 'इंदिरानगर']),
        ('${DEMO_IDS.locWhitefield}', '${DEMO_IDS.cityBengaluru}', 'Whitefield', 'व्हाइटफील्ड', 'whitefield', 12.9698, 77.7500, ARRAY['whitefield', 'itpl', 'व्हाइटफील्ड']),
        ('${DEMO_IDS.locHsr}', '${DEMO_IDS.cityBengaluru}', 'HSR Layout', 'एचएसआर लेआउट', 'hsr-layout', 12.9121, 77.6446, ARRAY['hsr', 'hsr layout', 'एचएसआर']),
        ('${DEMO_IDS.locNoida62}', '${DEMO_IDS.cityDelhi}', 'Noida Sector 62', 'नोएडा सेक्टर 62', 'noida-sector-62', 28.6279, 77.3649, ARRAY['noida', 'sector 62', 'नोएडा']),
        ('${DEMO_IDS.locAndheri}', '${DEMO_IDS.cityMumbai}', 'Andheri East', 'अंधेरी ईस्ट', 'andheri-east', 19.1136, 72.8697, ARRAY['andheri', 'andheri east', 'अंधेरी'])
      ON CONFLICT (id) DO NOTHING;
    `);

    // 3. Job families, Role titles, Skills, Bilingual Synonyms
    await client.query(`
      INSERT INTO job_families (id, slug, label_key, label_en, label_hi) VALUES
        ('${DEMO_IDS.famFrontline}', 'frontline-operations', 'family.frontline', 'Frontline & Operations', 'फ्रंटलाइन और ऑपरेशंस'),
        ('${DEMO_IDS.famSkilled}', 'skilled-trades', 'family.skilled', 'Skilled Trades & Field', 'कुशल कार्य और फील्ड'),
        ('${DEMO_IDS.famTech}', 'technology-professional', 'family.tech', 'Technology & Professional', 'टेक्नोलॉजी और प्रोफेशनल')
      ON CONFLICT (id) DO NOTHING;
    `);

    await client.query(`
      INSERT INTO role_titles (id, family_id, slug, label_key, label_en, label_hi) VALUES
        ('${DEMO_IDS.roleTelecaller}', '${DEMO_IDS.famFrontline}', 'telecaller', 'role.telecaller', 'Telecaller / Voice Support', 'टेलीकॉलर / वॉयस सपोर्ट'),
        ('${DEMO_IDS.roleDelivery}', '${DEMO_IDS.famFrontline}', 'delivery-partner', 'role.delivery', 'Delivery Executive', 'डिलीवरी एग्जीक्यूटिव'),
        ('${DEMO_IDS.roleWarehouse}', '${DEMO_IDS.famFrontline}', 'warehouse-associate', 'role.warehouse', 'Warehouse Associate', 'वेयरहाउस एसोसिएट'),
        ('${DEMO_IDS.roleRetailSales}', '${DEMO_IDS.famFrontline}', 'retail-sales', 'role.retail_sales', 'Retail Sales Associate', 'रिटेल सेल्स एसोसिएट'),
        ('${DEMO_IDS.roleElectrician}', '${DEMO_IDS.famSkilled}', 'field-technician', 'role.technician', 'Field Service Technician', 'फील्ड सर्विस टेक्नीशियन'),
        ('${DEMO_IDS.roleSoftwareEng}', '${DEMO_IDS.famTech}', 'software-engineer', 'role.software_eng', 'Full-Stack Software Engineer', 'फुल-स्टैक सॉफ्टवेयर इंजीनियर')
      ON CONFLICT (id) DO NOTHING;
    `);

    await client.query(`
      INSERT INTO skills (id, normalized_name, label_key, label_en, label_hi) VALUES
        ('${DEMO_IDS.skillHindiComm}', 'hindi-communication', 'skill.hindi_comm', 'Hindi Communication', 'हिंदी संवाद कौशल'),
        ('${DEMO_IDS.skillEnglishComm}', 'english-communication', 'skill.english_comm', 'English Communication', 'अंग्रेज़ी संवाद कौशल'),
        ('${DEMO_IDS.skillCrmCalling}', 'crm-calling', 'skill.crm_calling', 'CRM & Outbound Calling', 'सीआरएम और आउटबाउंड कॉलिंग'),
        ('${DEMO_IDS.skillTwoWheeler}', 'two-wheeler-dl', 'skill.two_wheeler', 'Two-Wheeler & Valid DL', 'दोपहिया वाहन और लाइसेंस'),
        ('${DEMO_IDS.skillInventory}', 'inventory-picking', 'skill.inventory', 'Inventory & Barcode Scanning', 'इन्वेंट्री और बारकोड स्कैनिंग'),
        ('${DEMO_IDS.skillTypeScript}', 'typescript-nextjs', 'skill.typescript', 'TypeScript & Next.js', 'टाइपस्क्रिप्ट और नेक्स्ट.जेएस'),
        ('${DEMO_IDS.skillPostgres}', 'postgresql-nestjs', 'skill.postgres', 'PostgreSQL & NestJS', 'पोस्टग्रेएसक्यूएल और नेस्टजेएस')
      ON CONFLICT (id) DO NOTHING;
    `);

    await client.query(`DELETE FROM taxonomy_synonyms`);
    await client.query(`
      INSERT INTO taxonomy_synonyms (entity_type, entity_id, locale, term) VALUES
        ('ROLE', '${DEMO_IDS.roleTelecaller}', 'hi', 'टेलीकॉलर'),
        ('ROLE', '${DEMO_IDS.roleTelecaller}', 'en', 'telecaller'),
        ('ROLE', '${DEMO_IDS.roleTelecaller}', 'hinglish', 'calling job'),
        ('ROLE', '${DEMO_IDS.roleTelecaller}', 'hinglish', 'bpo voice'),
        ('ROLE', '${DEMO_IDS.roleDelivery}', 'hi', 'डिलीवरी'),
        ('ROLE', '${DEMO_IDS.roleDelivery}', 'en', 'delivery'),
        ('ROLE', '${DEMO_IDS.roleDelivery}', 'hinglish', 'rider'),
        ('ROLE', '${DEMO_IDS.roleWarehouse}', 'hi', 'वेयरहाउस'),
        ('ROLE', '${DEMO_IDS.roleWarehouse}', 'hi', 'गोदाम'),
        ('ROLE', '${DEMO_IDS.roleWarehouse}', 'en', 'warehouse'),
        ('ROLE', '${DEMO_IDS.roleWarehouse}', 'hinglish', 'packing helper'),
        ('ROLE', '${DEMO_IDS.roleSoftwareEng}', 'hi', 'सॉफ्टवेयर इंजीनियर'),
        ('ROLE', '${DEMO_IDS.roleSoftwareEng}', 'en', 'developer'),
        ('ROLE', '${DEMO_IDS.roleSoftwareEng}', 'en', 'fullstack')
    `);

    // 4. Demo Users & Identities
    const users = [
      { id: DEMO_IDS.adminUser, role: 'PLATFORM_ADMIN', locale: 'en', email: 'admin@demo.kaamsetu.in', phone: '+919000000001' },
      { id: DEMO_IDS.employer1User, role: 'USER', locale: 'en', email: 'employer@demo.kaamsetu.in', phone: '+919000000002' },
      { id: DEMO_IDS.employer2User, role: 'USER', locale: 'en', email: 'hr@bharatfin.demo.in', phone: '+919000000003' },
      { id: DEMO_IDS.employer3User, role: 'USER', locale: 'en', email: 'founder@freshbites.demo.in', phone: '+919000000004' },
      { id: DEMO_IDS.agencyUser, role: 'USER', locale: 'en', email: 'agency@talentbridge.demo.in', phone: '+919000000005' },
      { id: DEMO_IDS.candidate1User, role: 'USER', locale: 'hi', email: 'ravi@demo.kaamsetu.in', phone: '+919876543210' },
      { id: DEMO_IDS.candidate2User, role: 'USER', locale: 'en', email: 'priya@demo.kaamsetu.in', phone: '+919876543211' },
    ];

    for (const u of users) {
      await client.query(
        `INSERT INTO users (id, status, locale, platform_role, last_login_at)
         VALUES ($1, 'ACTIVE', $2, $3, NOW())
         ON CONFLICT (id) DO NOTHING`,
        [u.id, u.locale, u.role],
      );
      await client.query(
        `INSERT INTO user_identities (user_id, type, normalized_lookup_hash, encrypted_value, display_masked, verified_at)
         VALUES ($1, 'EMAIL', $2, $3, $4, NOW())
         ON CONFLICT (type, normalized_lookup_hash) DO NOTHING`,
        [u.id, hashLookup(u.email), encryptDemo(u.email), maskIdentity('EMAIL', u.email)],
      );
      await client.query(
        `INSERT INTO user_identities (user_id, type, normalized_lookup_hash, encrypted_value, display_masked, verified_at)
         VALUES ($1, 'PHONE', $2, $3, $4, NOW())
         ON CONFLICT (type, normalized_lookup_hash) DO NOTHING`,
        [u.id, hashLookup(u.phone), encryptDemo(u.phone), maskIdentity('PHONE', u.phone)],
      );
    }

    // 5. Demo Candidate Profiles & Preferences
    await client.query(`
      INSERT INTO candidate_profiles (user_id, display_name, headline, summary, years_equivalent_months, current_city_id, discoverability)
      VALUES
        ('${DEMO_IDS.candidate1User}', 'Ravi Kumar [DEMO]', 'Customer Support & Telecalling Executive', '2 years experience in Hindi/English inbound and outbound customer calls and order support.', 24, '${DEMO_IDS.cityBengaluru}', 'OPT_IN_SEARCH'),
        ('${DEMO_IDS.candidate2User}', 'Priya Sharma [DEMO]', 'Full-Stack TypeScript & PostgreSQL Engineer', '4 years building scalable Next.js and NestJS SaaS applications.', 48, '${DEMO_IDS.cityBengaluru}', 'PRIVATE')
      ON CONFLICT (user_id) DO NOTHING;
    `);

    await client.query(`
      INSERT INTO candidate_preferences (user_id, start_locality_id, max_commute_minutes, salary_floor_minor, salary_period, availability_date, shift_preferences, work_modes, employment_types, outreach_enabled, outreach_window, locale)
      VALUES
        ('${DEMO_IDS.candidate1User}', '${DEMO_IDS.locKoramangala}', 40, 1800000, 'MONTHLY', CURRENT_DATE, ARRAY['DAY', 'ROTATIONAL'], ARRAY['ONSITE', 'HYBRID'], ARRAY['FULL_TIME'], TRUE, '10:00-19:00 IST', 'hi'),
        ('${DEMO_IDS.candidate2User}', '${DEMO_IDS.locIndiranagar}', 45, 140000000, 'ANNUAL', CURRENT_DATE + 15, ARRAY['DAY', 'FLEXIBLE'], ARRAY['HYBRID', 'REMOTE'], ARRAY['FULL_TIME'], FALSE, '10:00-18:00 IST', 'en')
      ON CONFLICT (user_id) DO NOTHING;
    `);

    await client.query(`
      INSERT INTO candidate_skills (candidate_id, skill_id, months, self_reported) VALUES
        ('${DEMO_IDS.candidate1User}', '${DEMO_IDS.skillHindiComm}', 24, TRUE),
        ('${DEMO_IDS.candidate1User}', '${DEMO_IDS.skillEnglishComm}', 18, TRUE),
        ('${DEMO_IDS.candidate1User}', '${DEMO_IDS.skillCrmCalling}', 24, TRUE),
        ('${DEMO_IDS.candidate2User}', '${DEMO_IDS.skillTypeScript}', 42, TRUE),
        ('${DEMO_IDS.candidate2User}', '${DEMO_IDS.skillPostgres}', 36, TRUE),
        ('${DEMO_IDS.candidate2User}', '${DEMO_IDS.skillEnglishComm}', 48, TRUE)
      ON CONFLICT (candidate_id, skill_id) DO NOTHING;
    `);

    await client.query(`
      INSERT INTO candidate_languages (candidate_id, language_code, proficiency) VALUES
        ('${DEMO_IDS.candidate1User}', 'hi', 'NATIVE'),
        ('${DEMO_IDS.candidate1User}', 'en', 'CONVERSATIONAL'),
        ('${DEMO_IDS.candidate2User}', 'en', 'FLUENT'),
        ('${DEMO_IDS.candidate2User}', 'hi', 'FLUENT')
      ON CONFLICT (candidate_id, language_code) DO NOTHING;
    `);

    await client.query(`
      INSERT INTO candidate_desired_roles (candidate_id, role_id) VALUES
        ('${DEMO_IDS.candidate1User}', '${DEMO_IDS.roleTelecaller}'),
        ('${DEMO_IDS.candidate1User}', '${DEMO_IDS.roleWarehouse}'),
        ('${DEMO_IDS.candidate2User}', '${DEMO_IDS.roleSoftwareEng}')
      ON CONFLICT (candidate_id, role_id) DO NOTHING;
    `);

    // 6. Demo Organizations, Memberships, Branches, Agency Grant, Verification Cases
    await client.query(`
      INSERT INTO organizations (id, type, legal_name, display_name, slug, status, verification_scope, verified_at, verification_expires_at, overview, overview_hi, website)
      VALUES
        ('${DEMO_IDS.orgMetroKart}', 'COMPANY', 'MetroKart Logistics Pvt Ltd (DEMO)', 'MetroKart Logistics [DEMO]', 'metrokart-logistics-demo', 'VERIFIED', 'GSTIN & Domain Verified (Demo)', NOW() - INTERVAL '10 days', NOW() + INTERVAL '355 days',
         'Fast-growing urban fulfillment & customer operations network across Bengaluru with transparent fixed pay and zero hiring fees.',
         'बेंगलुरु में पारदर्शी फिक्स्ड वेतन और बिना किसी जॉब फीस के तेजी से बढ़ता लॉजिस्टिक्स और कस्टमर ऑपरेशंस नेटवर्क।',
         'https://metrokart.example.in'),
        ('${DEMO_IDS.orgBharatFin}', 'COMPANY', 'BharatFin Advisory Services LLP (DEMO)', 'BharatFin Advisory [DEMO]', 'bharatfin-advisory-demo', 'VERIFIED', 'CIN & Official Domain Verified (Demo)', NOW() - INTERVAL '5 days', NOW() + INTERVAL '360 days',
         'Digital financial technology & customer advisory firm building inclusive credit tools in India.',
         'भारत में समावेशी वित्तीय सेवाएं बनाने वाली डिजिटल फिनटेक कंपनी।',
         'https://bharatfin.example.in'),
        ('${DEMO_IDS.orgFreshBites}', 'COMPANY', 'FreshBites Cloud Kitchens Pvt Ltd (DEMO)', 'FreshBites Kitchens [DEMO]', 'freshbites-kitchens-demo', 'UNDER_REVIEW', NULL, NULL, NULL,
         'Neighborhood cloud kitchens hiring local delivery and store staff (demo pending verification).',
         'लोकल डिलीवरी और स्टोर स्टाफ की भर्ती करने वाला क्लाउड किचन (सत्यापन लंबित डेमो)।',
         'https://freshbites.example.in'),
        ('${DEMO_IDS.orgTalentBridge}', 'AGENCY', 'TalentBridge Staffing Solutions Pvt Ltd (DEMO)', 'TalentBridge Staffing [DEMO]', 'talentbridge-staffing-demo', 'VERIFIED', 'Agency GSTIN & Compliance Verified (Demo)', NOW() - INTERVAL '7 days', NOW() + INTERVAL '358 days',
         'Authorized staffing partner hiring transparently for verified enterprise clients.',
         'सत्यापित कंपनियों के लिए पारदर्शी भर्ती करने वाला अधिकृत स्टाफिंग पार्टनर।',
         'https://talentbridge.example.in')
      ON CONFLICT (id) DO NOTHING;
    `);

    const memberships = [
      { id: '42000000-0000-4000-8000-000000000001', orgId: DEMO_IDS.orgMetroKart, userId: DEMO_IDS.employer1User, roles: ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'BILLING_MANAGER'] },
      { id: '42000000-0000-4000-8000-000000000002', orgId: DEMO_IDS.orgBharatFin, userId: DEMO_IDS.employer2User, roles: ['ORG_OWNER', 'RECRUITER', 'HIRING_MANAGER', 'BILLING_MANAGER'] },
      { id: '42000000-0000-4000-8000-000000000003', orgId: DEMO_IDS.orgFreshBites, userId: DEMO_IDS.employer3User, roles: ['ORG_OWNER', 'RECRUITER'] },
      { id: '42000000-0000-4000-8000-000000000004', orgId: DEMO_IDS.orgTalentBridge, userId: DEMO_IDS.agencyUser, roles: ['ORG_OWNER', 'AGENCY_RECRUITER'] },
    ];
    for (const m of memberships) {
      await client.query(
        `INSERT INTO org_memberships (id, org_id, user_id, status) VALUES ($1, $2, $3, 'ACTIVE') ON CONFLICT (org_id, user_id) DO NOTHING`,
        [m.id, m.orgId, m.userId],
      );
      for (const role of m.roles) {
        await client.query(
          `INSERT INTO membership_roles (membership_id, role) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [m.id, role],
        );
      }
    }

    await client.query(`
      INSERT INTO branches (id, org_id, city_id, locality_id, label, address_private, public_landmark, latitude, longitude) VALUES
        ('${DEMO_IDS.branchMetroKoramangala}', '${DEMO_IDS.orgMetroKart}', '${DEMO_IDS.cityBengaluru}', '${DEMO_IDS.locKoramangala}', 'Koramangala Hub', '3rd Floor, 80 Feet Road, 4th Block, Koramangala, Bengaluru 560034', 'Near Sony World Signal, Koramangala', 12.9352, 77.6245),
        ('${DEMO_IDS.branchMetroWhitefield}', '${DEMO_IDS.orgMetroKart}', '${DEMO_IDS.cityBengaluru}', '${DEMO_IDS.locWhitefield}', 'Whitefield Fulfillment Center', 'Plot 14, EPIP Zone, Whitefield, Bengaluru 560066', 'Opposite ITPL Main Gate, Whitefield', 12.9698, 77.7500),
        ('${DEMO_IDS.branchBharatHsr}', '${DEMO_IDS.orgBharatFin}', '${DEMO_IDS.cityBengaluru}', '${DEMO_IDS.locHsr}', 'HSR Tech Office', '27th Main Road, Sector 1, HSR Layout, Bengaluru 560102', 'Near Agara Lake Junction, HSR Layout', 12.9121, 77.6446),
        ('${DEMO_IDS.branchFreshIndiranagar}', '${DEMO_IDS.orgFreshBites}', '${DEMO_IDS.cityBengaluru}', '${DEMO_IDS.locIndiranagar}', 'Indiranagar Kitchen', '12th Main, HAL 2nd Stage, Indiranagar, Bengaluru 560038', 'Near Indiranagar Metro Station', 12.9784, 77.6408)
      ON CONFLICT (id) DO NOTHING;
    `);

    await client.query(`
      INSERT INTO verification_cases (id, org_id, type, status, submitted_notes, evidence_json, reviewed_by, approved_at, expires_at) VALUES
        ('43000000-0000-4000-8000-000000000001', '${DEMO_IDS.orgMetroKart}', 'GSTIN_CIN', 'VERIFIED', 'Demo GSTIN verification', '{"gstin":"29AABCM1234F1Z5","demo":true}'::jsonb, '${DEMO_IDS.adminUser}', NOW() - INTERVAL '10 days', NOW() + INTERVAL '355 days'),
        ('43000000-0000-4000-8000-000000000002', '${DEMO_IDS.orgFreshBites}', 'GSTIN_CIN', 'UNDER_REVIEW', 'Awaiting admin review (demo)', '{"gstin":"29AABCF9999K1Z2","demo":true}'::jsonb, NULL, NULL, NULL)
      ON CONFLICT (id) DO NOTHING;
    `);

    await client.query(`
      INSERT INTO agency_grants (id, agency_org_id, client_org_id, scope_json, approved_by, expires_at) VALUES
        ('44000000-0000-4000-8000-000000000001', '${DEMO_IDS.orgTalentBridge}', '${DEMO_IDS.orgMetroKart}', '{"allowed_roles":["telecaller","warehouse-associate"],"max_open_jobs":10}'::jsonb, '${DEMO_IDS.employer1User}', NOW() + INTERVAL '180 days')
      ON CONFLICT (id) DO NOTHING;
    `);

    // 7. Demo Jobs & Versions (including an Expired Demo Job for testing)
    const jobsToSeed = [
      {
        jobId: DEMO_IDS.jobTelecaller,
        verId: DEMO_IDS.jobVerTelecaller,
        orgId: DEMO_IDS.orgMetroKart,
        hiringOrgId: DEMO_IDS.orgMetroKart,
        creatorId: DEMO_IDS.employer1User,
        slug: 'hindi-english-telecaller-koramangala-demo',
        status: 'PUBLISHED',
        roleId: DEMO_IDS.roleTelecaller,
        title: 'Customer Support Telecaller (Hindi + English) [DEMO]',
        titleHi: 'कस्टमर सपोर्ट टेलीकॉलर (हिंदी + अंग्रेज़ी) [डेमो]',
        desc: 'Handle inbound & outbound customer delivery support calls from our Koramangala office. Paid training provided. Zero joining or registration fees.',
        descHi: 'कोरमंगला ऑफिस से कस्टमर डिलीवरी सपोर्ट कॉल संभालें। पेड ट्रेनिंग उपलब्ध। कोई जॉइनिंग या रजिस्ट्रेशन फीस नहीं।',
        workMode: 'ONSITE',
        empType: 'FULL_TIME',
        minExp: 6,
        maxExp: 48,
        minQual: '12th Pass / Graduate',
        payMin: 1800000, // ₹18,000/month in paise
        payMax: 2400000, // ₹24,000/month in paise
        payPeriod: 'MONTHLY',
        payBasis: 'TAKE_HOME_ESTIMATE',
        incentive: 'Up to ₹4,000/month attendance & CSAT bonus (separate from fixed pay)',
        shiftDetails: 'Day Shift: 09:30 AM – 06:30 PM IST',
        shiftType: 'DAY',
        weeklyOffs: '1 rotational weekly off (Sunday mostly)',
        travel: 'Office-based role; no field travel required',
        openings: 8,
        applyMode: 'PROFILE_OR_RESUME',
        branchId: DEMO_IDS.branchMetroKoramangala,
        skills: [DEMO_IDS.skillHindiComm, DEMO_IDS.skillEnglishComm, DEMO_IDS.skillCrmCalling],
        expiresDays: 28,
      },
      {
        jobId: DEMO_IDS.jobWarehouse,
        verId: DEMO_IDS.jobVerWarehouse,
        orgId: DEMO_IDS.orgMetroKart,
        hiringOrgId: DEMO_IDS.orgMetroKart,
        creatorId: DEMO_IDS.employer1User,
        slug: 'warehouse-picking-associate-whitefield-demo',
        status: 'PUBLISHED',
        roleId: DEMO_IDS.roleWarehouse,
        title: 'Warehouse Picking & Packing Associate [DEMO]',
        titleHi: 'वेयरहाउस पिकिंग और पैकिंग एसोसिएट [डेमो]',
        desc: 'Scan barcodes, sort e-commerce parcels, and dispatch orders safely at Whitefield hub. PF + ESIC included. Resume not required.',
        descHi: 'व्हाइटफील्ड हब पर बारकोड स्कैनिंग, पार्सल सॉर्टिंग और डिस्पैच। पीएफ + ईएसआईसी शामिल। रिज्यूमे जरूरी नहीं।',
        workMode: 'ONSITE',
        empType: 'FULL_TIME',
        minExp: 0,
        maxExp: 36,
        minQual: '10th Pass',
        payMin: 1650000,
        payMax: 2000000,
        payPeriod: 'MONTHLY',
        payBasis: 'GROSS',
        incentive: '₹1,500 night-shift allowance when rostered',
        shiftDetails: 'Rotational Shifts (07:00–16:00 or 14:00–23:00 IST)',
        shiftType: 'ROTATIONAL',
        weeklyOffs: '1 fixed weekly off per week',
        travel: 'Warehouse floor only',
        openings: 15,
        applyMode: 'PROFILE_ONLY',
        branchId: DEMO_IDS.branchMetroWhitefield,
        skills: [DEMO_IDS.skillInventory, DEMO_IDS.skillHindiComm],
        expiresDays: 25,
      },
      {
        jobId: DEMO_IDS.jobSoftwareEng,
        verId: DEMO_IDS.jobVerSoftwareEng,
        orgId: DEMO_IDS.orgBharatFin,
        hiringOrgId: DEMO_IDS.orgBharatFin,
        creatorId: DEMO_IDS.employer2User,
        slug: 'fullstack-typescript-engineer-hsr-demo',
        status: 'PUBLISHED',
        roleId: DEMO_IDS.roleSoftwareEng,
        title: 'Full-Stack Software Engineer (Next.js + NestJS) [DEMO]',
        titleHi: 'फुल-स्टैक सॉफ्टवेयर इंजीनियर (नेक्स्ट.जेएस + नेस्टजेएस) [डेमो]',
        desc: 'Build reliable fintech web products and PostgreSQL APIs with our HSR Layout product engineering team. Hybrid 3 days/week.',
        descHi: 'एचएसआर लेआउट प्रोडक्ट इंजीनियरिंग टीम के साथ फिनटेक वेब प्रोडक्ट और पोस्टग्रेएसक्यूएल एपीआई बनाएं।',
        workMode: 'HYBRID',
        empType: 'FULL_TIME',
        minExp: 24,
        maxExp: 72,
        minQual: 'B.Tech / B.E. / Equivalent practical experience',
        payMin: 150000000, // ₹15,00,000/yr in paise
        payMax: 220000000, // ₹22,00,000/yr in paise
        payPeriod: 'ANNUAL',
        payBasis: 'GROSS',
        incentive: 'Annual performance bonus up to 10% + health insurance',
        shiftDetails: 'Flexible Day Hours (10:00 AM – 07:00 PM IST)',
        shiftType: 'FLEXIBLE',
        weeklyOffs: '2 weekly offs (Saturday & Sunday)',
        travel: 'Occasional team offsites only',
        openings: 3,
        applyMode: 'RESUME_REQUIRED',
        branchId: DEMO_IDS.branchBharatHsr,
        skills: [DEMO_IDS.skillTypeScript, DEMO_IDS.skillPostgres, DEMO_IDS.skillEnglishComm],
        expiresDays: 30,
      },
      {
        jobId: DEMO_IDS.jobExpiredDemo,
        verId: DEMO_IDS.jobVerExpiredDemo,
        orgId: DEMO_IDS.orgMetroKart,
        hiringOrgId: DEMO_IDS.orgMetroKart,
        creatorId: DEMO_IDS.employer1User,
        slug: 'expired-delivery-opening-koramangala-demo',
        status: 'EXPIRED',
        roleId: DEMO_IDS.roleDelivery,
        title: 'Delivery Partner (Expired Demo Listing)',
        titleHi: 'डिलीवरी पार्टनर (समाप्त डेमो जॉब)',
        desc: 'This listing has passed its expiry date and is retained to verify expired-job safeguards.',
        descHi: 'यह जॉब समाप्त हो चुकी है और एक्सपायर नियमों की जांच के लिए रखी गई है।',
        workMode: 'FIELD',
        empType: 'FULL_TIME',
        minExp: 0,
        maxExp: 24,
        minQual: '10th Pass',
        payMin: 1700000,
        payMax: 2100000,
        payPeriod: 'MONTHLY',
        payBasis: 'TAKE_HOME_ESTIMATE',
        incentive: 'Per-parcel bonus',
        shiftDetails: 'Day Shift (08:00 – 18:00 IST)',
        shiftType: 'DAY',
        weeklyOffs: '1 weekly off',
        travel: 'Local 5 km delivery zone',
        openings: 4,
        applyMode: 'PROFILE_ONLY',
        branchId: DEMO_IDS.branchMetroKoramangala,
        skills: [DEMO_IDS.skillTwoWheeler],
        expiresDays: -2,
      },
    ];

    for (const j of jobsToSeed) {
      const firstPub = j.expiresDays > 0 ? "NOW() - INTERVAL '2 days'" : "NOW() - INTERVAL '32 days'";
      const expExpr = j.expiresDays > 0 ? `NOW() + INTERVAL '${j.expiresDays} days'` : `NOW() - INTERVAL '2 days'`;

      await client.query(`
        INSERT INTO jobs (id, org_id, hiring_org_id, creator_id, public_slug, status, first_published_at, expires_at, last_reconfirmed_at)
        VALUES ($1, $2, $3, $4, $5, $6, ${firstPub}, ${expExpr}, NOW() - INTERVAL '1 day')
        ON CONFLICT (id) DO NOTHING
      `, [j.jobId, j.orgId, j.hiringOrgId, j.creatorId, j.slug, j.status]);

      await client.query(`
        INSERT INTO job_versions (
          id, job_id, version_no, role_id, title, title_hi, description, description_hi,
          work_mode, employment_type, min_exp_months, max_exp_months, min_qualification,
          fixed_pay_min_minor, fixed_pay_max_minor, pay_period, pay_basis, pay_employer_declared,
          currency, incentive_details, shift_details, shift_type, weekly_offs, travel_expectations,
          openings, apply_mode, screening_required, published_at, search_vector
        )
        VALUES (
          $1, $2, 1, $3, $4, $5, $6, $7,
          $8, $9, $10, $11, $12,
          $13, $14, $15, $16, TRUE,
          'INR', $17, $18, $19, $20, $21,
          $22, $23, FALSE, NOW() - INTERVAL '2 days',
          to_tsvector('simple', $4 || ' ' || $5 || ' ' || $6 || ' ' || $7)
        )
        ON CONFLICT (id) DO NOTHING
      `, [
        j.verId, j.jobId, j.roleId, j.title, j.titleHi, j.desc, j.descHi,
        j.workMode, j.empType, j.minExp, j.maxExp, j.minQual,
        j.payMin, j.payMax, j.payPeriod, j.payBasis,
        j.incentive, j.shiftDetails, j.shiftType, j.weeklyOffs, j.travel,
        j.openings, j.applyMode,
      ]);

      await client.query(`UPDATE jobs SET live_version_id = $1 WHERE id = $2 AND live_version_id IS NULL`, [j.verId, j.jobId]);

      await client.query(`
        INSERT INTO job_sites (job_version_id, branch_id, openings)
        VALUES ($1, $2, $3)
        ON CONFLICT (job_version_id, branch_id) DO NOTHING
      `, [j.verId, j.branchId, j.openings]);

      for (const skillId of j.skills) {
        await client.query(`
          INSERT INTO job_skills (job_version_id, skill_id, requirement)
          VALUES ($1, $2, 'REQUIRED')
          ON CONFLICT DO NOTHING
        `, [j.verId, skillId]);
      }
    }

    // 8. Demo Interview Slot on Telecaller job
    await client.query(`
      INSERT INTO interview_slots (id, job_id, start_at, end_at, timezone, capacity, mode, venue_summary, landmark, accessibility_notes, private_instructions, status)
      VALUES (
        '55000000-0000-4000-8000-000000000001',
        '${DEMO_IDS.jobTelecaller}',
        NOW() + INTERVAL '2 days',
        NOW() + INTERVAL '2 days' + INTERVAL '2 hours',
        'Asia/Kolkata',
        5,
        'WALK_IN',
        'MetroKart Koramangala Hub, 3rd Floor',
        'Near Sony World Signal, Koramangala',
        'Elevator access available; drinking water & waiting lounge on 3rd floor',
        'Ask for HR Desk (Ms. Ananya) and show your Walk-in Pass code. Carry original ID only for gate security.',
        'OPEN'
      )
      ON CONFLICT (id) DO NOTHING;
    `);

    // 9. Plans, Plan Versions, Initial Demo Credits & Regional Job Templates
    await client.query(`
      INSERT INTO plans (id, code, label, label_hi, status) VALUES
        ('${DEMO_IDS.planStarter}', 'STARTER_FREE', 'Starter (Free)', 'स्टार्टर (निःशुल्क)', 'ACTIVE'),
        ('${DEMO_IDS.planGrowth}', 'GROWTH_MONTHLY', 'Growth Hiring Plan', 'ग्रोथ हायरिंग प्लान', 'ACTIVE'),
        ('${DEMO_IDS.planEnterprise}', 'ENTERPRISE_ANNUAL', 'Enterprise Multi-Site', 'एंटरप्राइज मल्टी-साइट', 'ACTIVE')
      ON CONFLICT (id) DO NOTHING;
    `);

    await client.query(`
      INSERT INTO plan_versions (id, plan_id, version, price_minor, currency, interval, entitlements_json) VALUES
        ('${DEMO_IDS.planVerStarter}', '${DEMO_IDS.planStarter}', 1, 0, 'INR', 'MONTHLY', '{"active_jobs":3,"team_seats":2,"sourcing_invites":5,"promotions":0}'::jsonb),
        ('${DEMO_IDS.planVerGrowth}', '${DEMO_IDS.planGrowth}', 1, 499900, 'INR', 'MONTHLY', '{"active_jobs":25,"team_seats":10,"sourcing_invites":100,"promotions":3}'::jsonb),
        ('${DEMO_IDS.planVerEnterprise}', '${DEMO_IDS.planEnterprise}', 1, 4999900, 'INR', 'ANNUAL', '{"active_jobs":250,"team_seats":50,"sourcing_invites":1000,"promotions":25,"sso":true,"webhooks":true}'::jsonb)
      ON CONFLICT (id) DO NOTHING;
    `);

    await client.query(`
      INSERT INTO credit_ledger (org_id, credit_type, delta, source_type, source_id, idempotency_key) VALUES
        ('${DEMO_IDS.orgMetroKart}', 'JOB_POST', 20, 'DEMO_SEED', 'seed-mk-jobs', 'seed-mk-jobs-v1'),
        ('${DEMO_IDS.orgMetroKart}', 'SOURCING_INVITE', 50, 'DEMO_SEED', 'seed-mk-src', 'seed-mk-src-v1'),
        ('${DEMO_IDS.orgBharatFin}', 'JOB_POST', 15, 'DEMO_SEED', 'seed-bf-jobs', 'seed-bf-jobs-v1'),
        ('${DEMO_IDS.orgTalentBridge}', 'JOB_POST', 15, 'DEMO_SEED', 'seed-tb-jobs', 'seed-tb-jobs-v1')
      ON CONFLICT (org_id, idempotency_key) DO NOTHING;
    `);

    await client.query(`
      INSERT INTO job_templates (id, org_id, role_id, city_id, name, name_hi, template_json, is_system) VALUES
        ('65000000-0000-4000-8000-000000000001', NULL, '${DEMO_IDS.roleTelecaller}', '${DEMO_IDS.cityBengaluru}',
         'Bengaluru Voice Telecaller Template', 'बेंगलुरु वॉयस टेलीकॉलर टेम्पलेट',
         '{"title":"Customer Support Telecaller","title_hi":"कस्टमर सपोर्ट टेलीकॉलर","description":"Inbound and outbound customer support calls in Hindi and English. Fixed monthly salary with zero fees.","description_hi":"हिंदी और अंग्रेज़ी में कस्टमर सपोर्ट कॉल। फिक्स्ड मासिक वेतन।","work_mode":"ONSITE","employment_type":"FULL_TIME","fixed_pay_min_minor":1800000,"fixed_pay_max_minor":2400000,"pay_period":"MONTHLY","pay_basis":"TAKE_HOME_ESTIMATE","shift_details":"Day Shift 09:30 - 18:30 IST","shift_type":"DAY","weekly_offs":"1 weekly off","apply_mode":"PROFILE_OR_RESUME","openings":5}'::jsonb,
         TRUE),
        ('65000000-0000-4000-8000-000000000002', NULL, '${DEMO_IDS.roleWarehouse}', '${DEMO_IDS.cityBengaluru}',
         'Warehouse Operations Shift Template', 'वेयरहाउस ऑपरेशंस शिफ्ट टेम्पलेट',
         '{"title":"Warehouse Operations Associate","title_hi":"वेयरहाउस ऑपरेशंस एसोसिएट","description":"Inventory picking, scanning, and packing in modern fulfillment hub. PF & ESIC provided.","description_hi":"इन्वेंट्री पिकिंग, स्कैनिंग और पैकिंग। पीएफ और ईएसआईसी उपलब्ध।","work_mode":"ONSITE","employment_type":"FULL_TIME","fixed_pay_min_minor":1600000,"fixed_pay_max_minor":2000000,"pay_period":"MONTHLY","pay_basis":"GROSS","shift_details":"Rotational 9-hour shift","shift_type":"ROTATIONAL","weekly_offs":"1 weekly off","apply_mode":"PROFILE_ONLY","openings":10}'::jsonb,
         TRUE)
      ON CONFLICT (id) DO NOTHING;
    `);

    await client.query('COMMIT');
    console.log('[seed] Clearly labeled DEMO data seeded successfully.');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  seed().catch((err) => {
    console.error('[seed] Failed:', err);
    process.exit(1);
  });
}
