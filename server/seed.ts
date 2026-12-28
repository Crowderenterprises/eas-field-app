import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BRAND, REVIEW_URL, ZELLE } from '../shared/brand.ts'
import { addDays, timestampNY, weekRange } from '../shared/format.ts'
import { reviewPreview } from '../shared/preview.ts'
import { assignJobNumbers } from '../shared/jobNumber.ts'
import { previousWeek } from '../shared/selectors.ts'
import type {
  CatalogItem,
  Customer,
  Estimate,
  Job,
  JobLine,
  JobSource,
  JobStatus,
  Payment,
  Photo,
  StoreData,
} from '../shared/types.ts'

function samplePhoto(file: string) {
  return `data:image/jpeg;base64,${readFileSync(join(dirname(fileURLToPath(import.meta.url)), file)).toString('base64')}`
}

const IVY_AFTER_PHOTO = samplePhoto('sample-ivy-after.jpg')
const COIL_BEFORE = samplePhoto('sample-coil-before.jpg')
const COIL_AFTER = samplePhoto('sample-coil-after.jpg')
const DUCT_BEFORE = samplePhoto('sample-duct-before.jpg')
const DUCT_AFTER = samplePhoto('sample-duct-after.jpg')
const DRYER_BEFORE = samplePhoto('sample-dryer-before.jpg')
const DRYER_AFTER = samplePhoto('sample-dryer-after.jpg')

const SIGNATURE =
  'data:image/svg+xml,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="80" viewBox="0 0 320 80"><path d="M12 52 C 36 18, 58 74, 92 42 S 150 16, 186 46 S 246 72, 308 28" fill="none" stroke="#1B354B" stroke-width="2.6" stroke-linecap="round"/></svg>`,
  )

function customer(
  id: string,
  name: string,
  phone: string,
  line1: string,
  city: string,
  zip: string,
  neighborhood: string,
  lat: number,
  lng: number,
  extra = '',
): Customer {
  const slug = name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '')
  return {
    id,
    name,
    phone,
    email: `${slug}.sample@example.com`,
    line1,
    city,
    state: 'GA',
    zip,
    neighborhood,
    lat,
    lng,
    notes: extra ? `Sample customer. Not a real account. ${extra}` : 'Sample customer. Not a real account.',
  }
}

const catalog: CatalogItem[] = [
  {
    id: 'cat_duct',
    name: 'Air duct cleaning',
    category: 'Air',
    description: 'Clean the supply and return ducts for the whole home. Floors are protected, a negative-air machine runs while each line is brushed and vacuumed, and the vents are wiped and reset. Before and after photos are included.',
    price: 349,
    active: true,
    unit: 'job',
    sortOrder: 0,
    sample: true,
    checklist: [
      'Walk the system with the customer',
      'Cover registers and protect floors',
      'Negative air machine running',
      'Supply and return lines cleaned',
      'Vents wiped and reset',
      'Before and after photos',
      'Customer walkthrough',
    ],
  },
  {
    id: 'cat_dryer',
    name: 'Dryer vent cleaning',
    category: 'Dryer',
    description: 'Remove lint from the dryer connection through the vent run to the exterior hood. Airflow at the hood is checked when the cleaning is done, and any crushed or disconnected section is noted.',
    price: 129,
    active: true,
    unit: 'job',
    sortOrder: 0,
    sample: true,
    checklist: [
      'Locate the exterior hood',
      'Note the lint level',
      'Clean the vent run',
      'Confirm airflow at the hood',
      'Before and after photos',
    ],
  },
  {
    id: 'cat_ac',
    name: 'AC disinfection',
    category: 'Air',
    description: 'Treat the indoor coil and condensate drain. The filter condition is noted, the coil access is opened, the treatment is applied, the drain pan is checked, and the system is restarted.',
    price: 179,
    active: true,
    unit: 'job',
    sortOrder: 0,
    sample: true,
    checklist: [
      'Filter condition noted',
      'Coil access opened',
      'Treatment applied',
      'Drain pan checked',
      'System restarted',
    ],
  },
  {
    id: 'cat_sweep',
    name: 'Chimney sweep',
    category: 'Chimney',
    description: 'Sweep the chimney flue and look over the firebox, cap, and crown. Soot is hauled away, and the customer is shown what the sweep found.',
    price: 219,
    active: true,
    unit: 'job',
    sortOrder: 0,
    sample: true,
    checklist: [
      'Visual inspection',
      'Sweep the flue',
      'Check cap and crown',
      'Haul soot away',
      'Before and after photos',
    ],
  },
  {
    id: 'cat_inspect',
    name: 'Chimney inspection',
    category: 'Chimney',
    description: 'Look over the firebox, flue, cap, and crown, then explain the findings. This visit is an inspection. Sweeping or repair is quoted separately if the look-over shows it is needed.',
    price: 149,
    active: true,
    unit: 'job',
    sortOrder: 0,
    sample: true,
    checklist: ['Firebox look-over', 'Flue look-over', 'Cap and crown noted', 'Findings explained'],
  },
  {
    id: 'cat_repair',
    name: 'Chimney repair',
    category: 'Chimney',
    description: 'Complete a minor chimney repair found on the look-over. The issue is diagnosed and explained, the repair is finished, and photos are taken before the customer walkthrough.',
    price: 289,
    active: true,
    unit: 'job',
    sortOrder: 0,
    sample: true,
    checklist: ['Diagnose the issue', 'Explain the repair', 'Complete the repair', 'Photos', 'Customer walkthrough'],
  },
  {
    id: 'cat_filter',
    name: 'Sample replacement filter',
    category: 'Add-ons/Materials',
    description: 'Supply and install a replacement air filter sized for the system. The old filter is removed, the new filter is seated, and the size is confirmed with the customer.',
    price: 24,
    active: true,
    unit: 'each',
    sortOrder: 0,
    sample: true,
    checklist: ['Confirm the filter size', 'Install the filter'],
  },
  {
    id: 'cat_cap',
    name: 'Chimney cap',
    category: 'Chimney',
    description: 'Supply and fit a chimney cap sized to the flue. The old cap is removed, the new cap is secured, and photos are taken of the finished fit.',
    price: 189,
    active: true,
    unit: 'job',
    sortOrder: 0,
    sample: true,
    checklist: ['Confirm the flue size', 'Remove the old cap', 'Fit the new cap', 'Photos'],
  },
  {
    id: 'cat_uv',
    name: 'UV light',
    category: 'Add-ons/Materials',
    description: 'Supply and install a UV light at the indoor coil. Coil access is confirmed, the light is mounted and powered, and the customer is shown the install.',
    price: 249,
    active: true,
    unit: 'job',
    sortOrder: 0,
    sample: true,
    checklist: ['Confirm the coil access', 'Install the UV light', 'Show the customer', 'Photos'],
  },
  {
    id: 'cat_coil',
    name: 'AC coil cleaning',
    category: 'Air',
    description: 'Clean the indoor evaporator coil. Coil access is opened, the coil is cleaned, the drain is checked, and photos are taken of the coil before and after.',
    price: 159,
    active: true,
    unit: 'job',
    sortOrder: 0,
    sample: true,
    checklist: ['Open the coil access', 'Clean the coil', 'Check the drain', 'Photos'],
  },
]

for (const [index, item] of catalog.entries()) {
  item.unit = 'job'
  item.sortOrder = index + 1
  item.sample = true
}

function linesFor(jobId: string, catalogIds: string[], doneCount = 0): JobLine[] {
  return catalogIds.map((catalogId) => {
    const item = catalog.find((entry) => entry.id === catalogId)
    if (!item) throw new Error(`Missing catalog item ${catalogId}`)
    return {
      id: `${jobId}_${catalogId}`,
      catalogId,
      name: item.name,
      description: item.description,
      price: item.price,
      quantity: 1,
      unit: item.unit || 'job',
      standardPrice: item.price,
      changedFromStandard: false,
      partsMaterials: item.category === 'Add-ons/Materials',
      checklist: item.checklist.map((label, index) => ({
        id: `chk_${index}`,
        label,
        done: index < doneCount,
      })),
    }
  })
}

type JobInput = {
  id: string
  customerId: string
  techId: string | null
  date: string
  start: string
  end: string
  status: JobStatus
  source?: JobSource
  catalogIds: string[]
  customerNotes?: string
  officeNotes?: string
  doneCount?: number
}

function makeJob(input: JobInput): Job {
  return {
    id: input.id,
    customerId: input.customerId,
    techId: input.techId,
    date: input.date,
    start: input.start,
    end: input.end,
    status: input.status,
    source: input.source ?? 'direct',
    lines: linesFor(input.id, input.catalogIds, input.doneCount ?? 0),
    customerNotes: input.customerNotes ?? '',
    officeNotes: input.officeNotes ?? '',
    createdAt: timestampNY(input.date, 6, 30),
    paySignName: '',
    paySignDataUrl: '',
    paySignedAt: null,
    paySignIp: '',
    signedTotal: null,
    originalLines: [],
    recordedByName: 'Sample office',
    recordedByUserId: null,
    updatedAt: timestampNY(input.date, 6, 30),
    payTerms: null,
    onMyWaySentAt: null,
    onMyWayTexted: false,
    arrivedAt: input.status === 'started' || input.status === 'completed' ? timestampNY(input.date, 8, 5) : null,
    completedAt: input.status === 'completed' ? timestampNY(input.date, 11, 0) : null,
    estimateSignToken: '',
    estimateSignUrl: '',
    estimateRemoteId: '',
    estimateRemoteNumber: '',
    estimateRemoteStatus: '',
  }
}

function paid(
  id: string,
  jobId: string,
  method: Payment['method'],
  amount: number,
  tip: number,
  when: string,
  extra: Partial<Payment> = {},
): Payment {
  return {
    id,
    jobId,
    method,
    status: 'succeeded',
    amount,
    tip,
    surcharge: 0,
    surchargePercent: 0,
    reference: `TEST-${id.replace('pay_', '').toUpperCase()}`,
    brand: method === 'tap_to_pay' ? 'Visa' : method === 'zelle' ? 'Zelle' : 'Card',
    last4: method === 'tap_to_pay' || method === 'card' ? '4242' : '',
    createdAt: when,
    confirmedAt: method === 'zelle' ? when : null,
    recordedByName: 'Sample office',
    recordedByUserId: null,
    ...extra,
  }
}

export function createSeed(today: string): StoreData {
  const week = weekRange(today)
  const prev = previousWeek(today)
  const yesterday = addDays(today, -1)
  const monday = week.start

  const customers: Customer[] = [
    customer('cust_jordan', 'Jordan Ellis', '(404) 555-0101', '1200 West Paces Ferry Rd NW', 'Atlanta', '30327', 'Buckhead', 33.849, -84.429, 'Two-story house. Dog in the backyard.'),
    customer('cust_priya', 'Priya Shah', '(404) 555-0102', '550 North Highland Ave NE', 'Atlanta', '30306', 'Virginia-Highland', 33.77, -84.353),
    customer('cust_andre', 'Andre Mitchell', '(404) 555-0103', '415 East Lake Dr', 'Decatur', '30030', 'Decatur', 33.775, -84.296, 'Filter door sticks.'),
    customer('cust_camila', 'Camila Ortiz', '(404) 555-0104', '850 Oak St SW', 'Atlanta', '30310', 'West End', 33.737, -84.422),
    customer('cust_helen', 'Helen Cho', '(404) 555-0105', '200 Johnson Ferry Rd NE', 'Sandy Springs', '30328', 'Sandy Springs', 33.93, -84.38),
    customer('cust_malik', 'Malik Turner', '(404) 555-0106', '3800 Main St', 'College Park', '30337', 'College Park', 33.653, -84.449),
    customer('cust_ruth', 'Ruth Bennett', '(404) 555-0107', '450 Cherokee Ave SE', 'Atlanta', '30312', 'Grant Park', 33.737, -84.368),
    customer('cust_chris', 'Chris Dalton', '(404) 555-0108', '1500 Hosea L Williams Dr NE', 'Atlanta', '30317', 'Kirkwood', 33.754, -84.326),
    customer('cust_nina', 'Nina Patel', '(404) 555-0109', '1400 Dresden Dr', 'Brookhaven', '30319', 'Brookhaven', 33.865, -84.34),
    customer('cust_samira', 'Samira Lewis', '(404) 555-0110', '2800 Atlanta Rd', 'Smyrna', '30080', 'Smyrna', 33.863, -84.515),
    customer('cust_owen', 'Owen Grant', '(404) 555-0111', '1080 Peachtree St NE', 'Atlanta', '30309', 'Midtown', 33.782, -84.383),
    customer('cust_paul', 'Paul Okonkwo', '(404) 555-0112', '600 Ralph McGill Blvd NE', 'Atlanta', '30312', 'Old Fourth Ward', 33.768, -84.37),
    customer('cust_lina', 'Lina Alvarez', '(404) 555-0113', '500 Flat Shoals Ave SE', 'Atlanta', '30316', 'East Atlanta', 33.74, -84.345),
    customer('cust_blake', 'Blake Romero', '(404) 555-0114', '900 Memorial Dr SE', 'Atlanta', '30316', 'Reynoldstown', 33.746, -84.36),
    customer('cust_ivy', 'Ivy Chen', '(404) 555-0115', '2100 Henderson Mill Rd', 'Atlanta', '30345', 'North Druid Hills', 33.819, -84.28),
    customer('cust_elena', 'Elena Ibarra', '(404) 555-0116', '700 Ponce de Leon Ave NE', 'Atlanta', '30306', 'Poncey-Highland', 33.772, -84.365),
    customer('cust_greg', 'Greg Foley', '(404) 555-0117', '3000 Piedmont Rd NE', 'Atlanta', '30305', 'Buckhead', 33.832, -84.37),
    customer('cust_tasha', 'Tasha Bloom', '(404) 555-0118', '1200 Virginia Ave', 'College Park', '30337', 'College Park', 33.656, -84.44),
    customer('cust_hope', 'Hope Keller', '(404) 555-0119', '800 Peachtree St NE', 'Atlanta', '30308', 'Midtown', 33.777, -84.385),
    {
      id: 'cust_demo_customer',
      name: 'Demo Customer (Test)',
      phone: '(305) 784-8543',
      email: 'demo.customer.test@example.com',
      line1: '3500 Peachtree Rd NE',
      city: 'Atlanta',
      state: 'GA',
      zip: '30326',
      neighborhood: 'Buckhead',
      lat: 33.852544,
      lng: -84.361986,
      notes: 'Sample customer. Not a real account.',
      geocodedAddress: '3500 Peachtree Rd NE, Atlanta, GA 30326',
    },
  ]

  const jobs: Job[] = [
    makeJob({ id: 'job_jordan', customerId: 'cust_jordan', techId: 'tech_marcus', date: today, start: '08:00', end: '10:00', status: 'scheduled', catalogIds: ['cat_duct'], customerNotes: 'Park in the driveway. Sample visit.' }),
    makeJob({ id: 'job_priya', customerId: 'cust_priya', techId: 'tech_marcus', date: today, start: '11:00', end: '12:30', status: 'on_my_way', catalogIds: ['cat_dryer'], customerNotes: 'Hood is on the alley side.' }),
    makeJob({ id: 'job_owen_today', customerId: 'cust_owen', techId: 'tech_marcus', date: today, start: '14:00', end: '15:30', status: 'scheduled', catalogIds: ['cat_inspect'] }),
    makeJob({ id: 'job_paul_today', customerId: 'cust_paul', techId: 'tech_marcus', date: today, start: '16:00', end: '17:30', status: 'scheduled', catalogIds: ['cat_dryer'] }),
    makeJob({ id: 'job_andre', customerId: 'cust_andre', techId: 'tech_alicia', date: today, start: '08:30', end: '10:30', status: 'started', catalogIds: ['cat_ac'], doneCount: 3, customerNotes: 'Filter door sticks.', officeNotes: 'Office already flagged the filter door.' }),
    makeJob({ id: 'job_camila', customerId: 'cust_camila', techId: 'tech_alicia', date: today, start: '13:00', end: '15:00', status: 'scheduled', source: 'mister_brush', catalogIds: ['cat_sweep'], officeNotes: 'Mister Brush referral. Do not text the customer.' }),
    makeJob({ id: 'job_helen', customerId: 'cust_helen', techId: 'tech_devin', date: today, start: '09:00', end: '11:30', status: 'completed', catalogIds: ['cat_duct', 'cat_dryer'], doneCount: 5, officeNotes: 'Balance is due on site. Practice Tap to Pay, the pay link, and Zelle here.' }),
    makeJob({ id: 'job_malik', customerId: 'cust_malik', techId: null, date: today, start: '14:00', end: '16:00', status: 'scheduled', catalogIds: ['cat_duct'], officeNotes: 'Unassigned. Drop this on a tech from the board.' }),
    makeJob({ id: 'job_ruth', customerId: 'cust_ruth', techId: 'tech_marcus', date: addDays(today, 1), start: '09:00', end: '11:00', status: 'scheduled', catalogIds: ['cat_repair'] }),
    makeJob({ id: 'job_chris', customerId: 'cust_chris', techId: 'tech_alicia', date: addDays(today, 1), start: '13:00', end: '14:30', status: 'scheduled', source: 'mister_brush', catalogIds: ['cat_dryer'], officeNotes: 'Mister Brush. Do not text.' }),
    makeJob({ id: 'job_nina', customerId: 'cust_nina', techId: 'tech_devin', date: addDays(today, 2), start: '10:00', end: '12:00', status: 'scheduled', catalogIds: ['cat_ac'] }),
    makeJob({ id: 'job_samira', customerId: 'cust_samira', techId: 'tech_marcus', date: addDays(today, 3), start: '08:00', end: '10:00', status: 'scheduled', catalogIds: ['cat_duct'] }),
    makeJob({ id: 'job_owen', customerId: 'cust_owen', techId: 'tech_marcus', date: yesterday, start: '08:00', end: '10:00', status: 'completed', catalogIds: ['cat_duct'], doneCount: 7 }),
    makeJob({ id: 'job_paul', customerId: 'cust_paul', techId: 'tech_marcus', date: addDays(today, -2), start: '13:00', end: '15:00', status: 'completed', catalogIds: ['cat_ac'], doneCount: 5 }),
    makeJob({ id: 'job_lina', customerId: 'cust_lina', techId: 'tech_alicia', date: monday === today ? yesterday : monday, start: '11:00', end: '13:00', status: 'completed', source: 'mister_brush', catalogIds: ['cat_sweep'], doneCount: 5, officeNotes: 'Mister Brush. Paid on the test pay page.' }),
    makeJob({ id: 'job_blake', customerId: 'cust_blake', techId: 'tech_devin', date: yesterday, start: '09:00', end: '10:30', status: 'completed', catalogIds: ['cat_dryer'], doneCount: 5, officeNotes: 'Customer said they sent Zelle. Office has not checked the bank.' }),
    makeJob({ id: 'job_ivy', customerId: 'cust_ivy', techId: 'tech_alicia', date: yesterday, start: '15:00', end: '16:30', status: 'completed', catalogIds: ['cat_ac'], doneCount: 5, officeNotes: 'Test pay link was recorded as sent. The customer has not paid.' }),
    makeJob({ id: 'job_hope', customerId: 'cust_nina', techId: 'tech_devin', date: yesterday, start: '11:00', end: '13:30', status: 'completed', catalogIds: ['cat_duct', 'cat_dryer', 'cat_ac'], doneCount: 5, officeNotes: 'Sample balance at or over the pay-over-time amount. The customer has not paid.' }),
    makeJob({ id: 'job_elena', customerId: 'cust_elena', techId: 'tech_alicia', date: prev.end, start: '09:00', end: '11:00', status: 'completed', source: 'mister_brush', catalogIds: ['cat_sweep'], doneCount: 5 }),
    makeJob({ id: 'job_greg', customerId: 'cust_greg', techId: 'tech_marcus', date: addDays(prev.start, 4), start: '10:00', end: '12:00', status: 'completed', source: 'mister_brush', catalogIds: ['cat_duct'], doneCount: 7 }),
    makeJob({ id: 'job_tasha', customerId: 'cust_tasha', techId: 'tech_devin', date: prev.start, start: '08:00', end: '09:30', status: 'completed', source: 'mister_brush', catalogIds: ['cat_dryer'], doneCount: 5 }),
    makeJob({ id: 'job_demo_customer', customerId: 'cust_demo_customer', techId: null, date: addDays(today, 1), start: '10:00', end: '12:00', status: 'scheduled', catalogIds: ['cat_duct', 'cat_dryer'], customerNotes: 'Demo visit. Sample data only.' }),
  ]

  const payments: Payment[] = [
    paid('pay_owen', 'job_owen', 'tap_to_pay', 349, 20, timestampNY(yesterday, 10, 5)),
    paid('pay_paul', 'job_paul', 'tap_to_pay', 179, 15, timestampNY(addDays(today, -2), 15, 10)),
    paid('pay_greg', 'job_greg', 'card', 349, 0, timestampNY(addDays(prev.start, 4), 12, 15)),
    paid('pay_lina', 'job_lina', 'apple_pay', 219, 0, timestampNY(monday === today ? yesterday : monday, 13, 20)),
    paid('pay_elena', 'job_elena', 'card', 219, 0, timestampNY(prev.end, 11, 10)),
    paid('pay_tasha', 'job_tasha', 'zelle', 129, 0, timestampNY(prev.start, 10, 0)),
    {
      id: 'pay_blake',
      jobId: 'job_blake',
      method: 'zelle',
      status: 'pending',
      amount: 129,
      tip: 0,
      surcharge: 0,
      surchargePercent: 0,
      reference: 'TEST-ZELLE-BLAKE',
      brand: 'Zelle',
      last4: '',
      createdAt: timestampNY(yesterday, 10, 40),
      confirmedAt: null,
      recordedByName: 'Sample office',
      recordedByUserId: null,
    },
  ]

  const estimates: Estimate[] = [
    {
      id: 'est_ruth',
      customerId: 'cust_ruth',
      techId: 'tech_marcus',
      status: 'draft',
      lines: [
        { id: 'est_ruth_1', name: 'Chimney repair', price: 289 },
        { id: 'est_ruth_2', name: 'Chimney cap', price: 189 },
      ],
      note: 'Sample quote. Cap only if the old one is loose.',
      signatureName: '',
      signatureDataUrl: '',
      signedAt: null,
      createdAt: timestampNY(today, 7, 15),
      jobId: null,
    },
    {
      id: 'est_hope',
      customerId: 'cust_hope',
      techId: 'tech_alicia',
      status: 'signed',
      lines: [
        { id: 'est_hope_1', name: 'Air duct cleaning', price: 349 },
        { id: 'est_hope_2', name: 'Dryer vent cleaning', price: 129 },
      ],
      note: 'Sample signed quote. Not a legal contract.',
      signatureName: 'Hope Keller',
      signatureDataUrl: SIGNATURE,
      signedAt: timestampNY(yesterday, 17, 5),
      createdAt: timestampNY(yesterday, 16, 40),
      jobId: null,
    },
    {
      id: 'est_greg',
      customerId: 'cust_greg',
      techId: 'tech_marcus',
      status: 'draft',
      lines: [
        { id: 'est_greg_1', name: 'Air duct cleaning', price: 349 },
        { id: 'est_greg_2', name: 'Chimney repair', price: 289 },
      ],
      note: 'Sample quote over the pay-over-time amount. Not a contract.',
      signatureName: '',
      signatureDataUrl: '',
      signedAt: null,
      createdAt: timestampNY(today, 7, 40),
      jobId: null,
    },
  ]

  const data: StoreData = {
    anchorDate: today,
    settings: {
      collectOnSite: true,
      zelleName: ZELLE.name,
      zelleContact: ZELLE.tag,
      zelleMemo: ZELLE.memo,
      reviewUrl: REVIEW_URL,
      misterBrushSplit: 0.5,
      payoutWeekday: 'monday',
      cardSurchargePercent: 0,
      payOverTimeMinimum: 500,
      tapToPayProvider: 'stripe_terminal',
      documentMessage: 'Hi <First>, here is your invoice from Express Air Solutions with photos of the work. Questions? Call (470) 470-4078.',
    },
    techs: [
      sampleTech('tech_marcus', 'Marcus Hale', '(404) 555-0191', 0.3, '#2F6DB5', ['30327', '30309', '30305', '30080']),
      sampleTech('tech_alicia', 'Alicia Nguyen', '(404) 555-0192', 0.3, '#247C7B', ['30308', '30306', '30310', '30312', '30317']),
      sampleTech('tech_devin', 'Devin Brooks', '(404) 555-0193', 0.3, '#1B354B', ['30316', '30328', '30337', '30345', '30030', '30319']),
    ],
    customers,
    catalog,
    jobs,
    payments,
    links: [
      {
        token: 'demo-ivy',
        jobId: 'job_ivy',
        amount: 179,
        createdAt: timestampNY(yesterday, 16, 45),
        sentVia: 'sms',
        sentAt: timestampNY(yesterday, 16, 46),
      },
      {
        token: 'demo-hope',
        jobId: 'job_hope',
        amount: 657,
        createdAt: timestampNY(yesterday, 13, 40),
        sentVia: null,
        sentAt: null,
      },
    ],
    messages: [
      {
        id: 'msg_andre_office',
        jobId: 'job_andre',
        authorName: BRAND.owner,
        authorRole: 'owner',
        body: 'Filter door sticks. Sample note from the office. The customer does not see this thread.',
        createdAt: timestampNY(today, 8, 5),
      },
      {
        id: 'msg_andre_tech',
        jobId: 'job_andre',
        authorName: 'Alicia Nguyen',
        authorRole: 'technician',
        body: 'Noted. I will photograph it before I close the panel.',
        createdAt: timestampNY(today, 8, 22),
      },
    ],
    estimates,
    timeEntries: [],
    reviews: [
      {
        id: 'rev_owen',
        jobId: 'job_owen',
        channel: 'sms',
        preview: reviewPreview('sms', 'Owen Grant', REVIEW_URL),
        createdAt: timestampNY(yesterday, 10, 20),
      },
    ],
    payouts: [
      { id: 'payout_marcus', techId: 'tech_marcus', amount: 80, note: 'Sample payout recorded by the office. Not a real transfer.', createdAt: timestampNY(addDays(prev.end, -1), 16, 0) },
      { id: 'payout_alicia', techId: 'tech_alicia', amount: 40, note: 'Sample payout recorded by the office. Not a real transfer.', createdAt: timestampNY(addDays(prev.end, -1), 16, 5) },
    ],
    cashHandoffs: [],
    settlements: [
      {
        id: 'settle_prev',
        start: prev.start,
        end: prev.end,
        note: 'Sample Sunday settlement. Not a real transfer to Mister Brush.',
        createdAt: timestampNY(prev.end, 18, 0),
      },
    ],
    activity: [
      { id: 'act_priya', jobId: 'job_priya', text: 'Status set to On my way. No text was sent.', createdAt: timestampNY(today, 10, 40) },
      { id: 'act_blake', jobId: 'job_blake', text: 'Zelle marked pending. The office still needs to check the bank.', createdAt: timestampNY(yesterday, 10, 40) },
      { id: 'act_ivy', jobId: 'job_ivy', text: 'Test pay link recorded as a text. Nothing was actually sent.', createdAt: timestampNY(yesterday, 16, 46) },
    ],
    photos: samplePhotos(today, yesterday),
    invoices: [],
    crmOutbox: [],
    auditLog: [],
    calendarOutbox: [],
    users: [],
    sessions: [],
    googleAllowlist: [],
    payRuleLog: [],
    zipMoves: [],
    crmLinks: [],
    processedWebhooks: [],
    processedStripeIds: [],
    tapAttempts: [],
    surchargeRefunds: [],
    unmatchedPayments: [
      {
        id: 'unmatched_sample',
        stripePaymentId: 'pi_test_unmatched_sample',
        chargeId: 'ch_test_unmatched_sample',
        amount: 12.34,
        description: 'Sample Tap to Pay with no job reference',
        reference: '',
        funding: 'credit',
        last4: '4242',
        brand: 'Visa',
        createdAt: timestampNY(today, 12, 10),
        reason: 'No EAS reference, and the amount did not match exactly one open job.',
      },
    ],
    syncPlan: [],
    documentSends: [],
    changeOrders: [],
  }
  for (const [index, item] of data.catalog.entries()) {
    item.unit = item.unit || 'job'
    item.sortOrder = item.sortOrder || index + 1
    item.sample = true
  }
  for (const job of data.jobs) {
    if (job.status !== 'completed' || !job.techId) continue
    const tech = data.techs.find((entry) => entry.id === job.techId)
    if (!tech) continue
    job.payTerms = {
      mode: tech.payMode,
      commissionRate: tech.commissionRate,
      flatByItem: { ...tech.flatByItem },
      tipsEnabled: tech.tipsEnabled,
      tipSplit: tech.tipSplit,
      tipTechShare: tech.tipTechShare,
      effectiveDate: job.date,
    }
  }
  assignJobNumbers(jobs)
  return data
}

export function createLiveStore(today: string): StoreData {
  const seeded = createSeed(today)
  return {
    ...seeded,
    techs: [sampleTech('tech_crowder', 'Ben', BRAND.phone, 0.3, '#1B354B', [])],
    customers: [],
    jobs: [],
    payments: [],
    links: [],
    messages: [],
    estimates: [],
    timeEntries: [],
    reviews: [],
    payouts: [],
    cashHandoffs: [],
    settlements: [],
    activity: [],
    photos: [],
    invoices: [],
    unmatchedPayments: [],
    crmOutbox: [],
    auditLog: [],
    calendarOutbox: [],
    users: [],
    sessions: [],
    googleAllowlist: [],
    payRuleLog: [],
    zipMoves: [],
    crmLinks: [],
    processedWebhooks: [],
    processedStripeIds: [],
    tapAttempts: [],
    surchargeRefunds: [],
    syncPlan: [],
    documentSends: [],
    changeOrders: [],
  }
}

export function storeLooksLikeSample(data: StoreData): boolean {
  return data.techs.some((tech) => tech.id === 'tech_marcus' || tech.id === 'tech_alicia' || tech.id === 'tech_devin')
    || data.customers.some((customer) => customer.notes.includes('Sample customer'))
}

const OLD_SAMPLE_DESCRIPTIONS = new Set([
  'Whole-home supply and return cleaning. Sample price.',
  'Lint removal from the dryer run to the exterior hood. Sample price.',
  'Coil and drain treatment. Sample price.',
  'Sweep and visual check of the flue. Sample price.',
  'Look over the firebox, flue, and cap. Sample price.',
  'Minor chimney repair after a look-over. Sample price.',
  'Parts and materials sample. Not on a paid sample job.',
  'Cap supply and fit. Sample price.',
  'UV light supply and install at the coil. Sample price.',
  'Clean the indoor coil. Sample price.',
])

function samplePhotos(today: string, yesterday: string): Photo[] {
  const photo = (id: string, jobId: string, kind: 'before' | 'after', label: string, dataUrl: string, date: string, hour: number, minute: number, recordedByName: string): Photo => ({
    id,
    jobId,
    kind,
    label,
    dataUrl,
    createdAt: timestampNY(date, hour, minute),
    recordedByName,
    recordedByUserId: null,
  })
  return [
    photo('photo_andre_coil_before', 'job_andre', 'before', 'Coil', COIL_BEFORE, today, 8, 40, 'Alicia Nguyen'),
    photo('photo_andre_coil_after', 'job_andre', 'after', 'Coil', COIL_AFTER, today, 9, 15, 'Alicia Nguyen'),
    photo('photo_helen_duct_before', 'job_helen', 'before', 'Vents', DUCT_BEFORE, today, 9, 10, 'Devin Brooks'),
    photo('photo_helen_duct_after', 'job_helen', 'after', 'Vents', DUCT_AFTER, today, 10, 40, 'Devin Brooks'),
    photo('photo_helen_dryer_before', 'job_helen', 'before', 'Dryer vent', DRYER_BEFORE, today, 9, 20, 'Devin Brooks'),
    photo('photo_helen_dryer_after', 'job_helen', 'after', 'Dryer vent', DRYER_AFTER, today, 10, 50, 'Devin Brooks'),
    photo('photo_jordan_duct_before', 'job_jordan', 'before', 'Vents', DUCT_BEFORE, today, 8, 5, 'Marcus Hale'),
    photo('photo_ivy_after', 'job_ivy', 'after', 'After', IVY_AFTER_PHOTO, yesterday, 16, 20, 'Alicia Nguyen'),
    photo('photo_ivy_flue_before', 'job_ivy', 'before', 'Flue', COIL_BEFORE, yesterday, 15, 10, 'Alicia Nguyen'),
    photo('photo_ivy_flue_after', 'job_ivy', 'after', 'Flue', IVY_AFTER_PHOTO, yesterday, 16, 25, 'Alicia Nguyen'),
  ]
}

/** Fill sample descriptions and demo photos on a store that was seeded before those were added. */
export function refreshSampleEstimateContent(data: StoreData): boolean {
  let changed = false
  const descriptions = new Map(catalog.map((item) => [item.id, item.description]))
  for (const item of data.catalog) {
    const next = descriptions.get(item.id)
    if (!next || item.description === next) continue
    if (OLD_SAMPLE_DESCRIPTIONS.has(item.description) || item.description.endsWith(' Sample price.') || item.description.endsWith(' Sample item.')) {
      item.description = next
      changed = true
    }
  }
  for (const job of data.jobs) {
    for (const line of job.lines) {
      const next = line.catalogId ? descriptions.get(line.catalogId) : undefined
      if (!next || line.description === next) continue
      if (!line.description || OLD_SAMPLE_DESCRIPTIONS.has(line.description) || line.description.endsWith(' Sample price.') || line.description.endsWith(' Sample item.')) {
        line.description = next
        changed = true
      }
    }
  }
  const today = data.jobs.find((job) => job.id === 'job_andre')?.date || data.jobs.find((job) => job.id === 'job_jordan')?.date
  const yesterday = data.jobs.find((job) => job.id === 'job_ivy')?.date
  if (today && yesterday) {
    for (const photo of samplePhotos(today, yesterday)) {
      if (!data.jobs.some((job) => job.id === photo.jobId)) continue
      if (data.photos.some((entry) => entry.id === photo.id)) continue
      data.photos.push(photo)
      changed = true
    }
  }
  return changed
}

export const SAMPLE_HOMES: Record<string, { homeAddress: string; homeLat: number; homeLng: number }> = {
  tech_marcus: { homeAddress: 'Sample home · Vinings', homeLat: 33.8648, homeLng: -84.4644 },
  tech_alicia: { homeAddress: 'Sample home · East Atlanta', homeLat: 33.7396, homeLng: -84.3434 },
  tech_devin: { homeAddress: 'Sample home · Chamblee', homeLat: 33.892, homeLng: -84.2988 },
}

function sampleTech(id: string, name: string, phone: string, commissionRate: number, color: string, areas: string[]): StoreData['techs'][number] {
  const home = SAMPLE_HOMES[id]
  return {
    id,
    name,
    phone,
    commissionRate,
    color,
    active: true,
    payMode: 'percent',
    flatByItem: {},
    tipsEnabled: true,
    tipSplit: 'tech',
    tipTechShare: 1,
    areas: areas.map((value, index) => ({
      id: `${id}_area_${index}`,
      kind: 'zip',
      value,
    })),
    ...(home ?? {}),
  }
}
