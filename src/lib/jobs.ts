export interface Job {
  id: string
  role: string
  company: string
  location: string
  salary: string
  tags: string[]
  /** hex accent used for the card header / glow */
  accent: string
  /** company initials for the logo chip */
  initials: string
  match: number // 0-100 match score
}

export const jobs: Job[] = [
  {
    id: 'j1',
    role: 'Senior Frontend Engineer',
    company: 'Aurora Labs',
    location: 'Remote · US',
    salary: '$165k – $190k',
    tags: ['React', 'TypeScript', 'WebGL'],
    accent: '#e8a55c',
    initials: 'AL',
    match: 96,
  },
  {
    id: 'j2',
    role: 'Product Designer',
    company: 'Nimbus',
    location: 'San Francisco, CA',
    salary: '$140k – $170k',
    tags: ['Figma', 'Design Systems', 'Motion'],
    accent: '#7aa2f7',
    initials: 'NB',
    match: 92,
  },
  {
    id: 'j3',
    role: 'ML Engineer',
    company: 'Helix AI',
    location: 'Remote · EU',
    salary: '$180k – $220k',
    tags: ['PyTorch', 'LLMs', 'MLOps'],
    accent: '#9ece6a',
    initials: 'HX',
    match: 89,
  },
  {
    id: 'j4',
    role: 'Growth Marketer',
    company: 'Lumen',
    location: 'New York, NY',
    salary: '$110k – $135k',
    tags: ['SEO', 'Lifecycle', 'Analytics'],
    accent: '#f7768e',
    initials: 'LM',
    match: 87,
  },
  {
    id: 'j5',
    role: 'Backend Engineer',
    company: 'Vertex',
    location: 'Remote · Global',
    salary: '$150k – $185k',
    tags: ['Go', 'Postgres', 'Kubernetes'],
    accent: '#bb9af7',
    initials: 'VX',
    match: 91,
  },
  {
    id: 'j6',
    role: 'Data Scientist',
    company: 'Cobalt',
    location: 'Austin, TX',
    salary: '$135k – $165k',
    tags: ['SQL', 'Python', 'Experimentation'],
    accent: '#2ac3de',
    initials: 'CB',
    match: 84,
  },
  {
    id: 'j7',
    role: 'Staff Product Manager',
    company: 'Northwind',
    location: 'Remote · US',
    salary: '$190k – $230k',
    tags: ['Strategy', '0→1', 'B2B SaaS'],
    accent: '#ff9e64',
    initials: 'NW',
    match: 88,
  },
  {
    id: 'j8',
    role: 'DevOps Engineer',
    company: 'Strata',
    location: 'London, UK',
    salary: '£90k – £120k',
    tags: ['AWS', 'Terraform', 'CI/CD'],
    accent: '#73daca',
    initials: 'ST',
    match: 90,
  },
  {
    id: 'j9',
    role: 'Mobile Engineer',
    company: 'Pulse',
    location: 'Remote · US',
    salary: '$145k – $175k',
    tags: ['Swift', 'Kotlin', 'React Native'],
    accent: '#e0af68',
    initials: 'PL',
    match: 86,
  },
]

export const categories = [
  'Engineering',
  'Design',
  'Product',
  'Marketing',
  'Data',
  'Remote',
]
