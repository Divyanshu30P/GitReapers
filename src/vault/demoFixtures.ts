import { CURRENT_VAULT_VERSION, type LearnedRule, type Profile } from './schema';

const encoder = new TextEncoder();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i]!;
    for (let bit = 0; bit < 8; bit += 1) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]!) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  chunk.set(encoder.encode(type), 4);
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return chunk;
}

/**
 * Creates a valid, spec-compliant RGBA PNG using uncompressed DEFLATE stored blocks.
 * Works identically in browser (decodable by createImageBitmap/Image) and Node/jsdom tests.
 */
export function createSyntheticPng(width: number, height: number, variant: 'photo' | 'id'): Uint8Array {
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowLen = 1 + width * 4;
  const raw = new Uint8Array(rowLen * height);

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowLen;
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < width; x += 1) {
      const idx = rowStart + 1 + x * 4;
      if (variant === 'photo') {
        // Textured portrait-like placeholder pattern (high entropy so PNG stays large)
        const dx = (x - width / 2) / (width * 0.28);
        const dyHead = (y - height * 0.36) / (height * 0.22);
        const dyBody = (y - height * 0.88) / (height * 0.34);
        const inHead = dx * dx + dyHead * dyHead <= 1;
        const inBody = dx * dx * 0.65 + dyBody * dyBody <= 1 && y > height * 0.52;
        const noise = ((x * 37 + y * 91) % 19) - 9;
        if (inHead) {
          raw[idx] = Math.min(255, Math.max(0, 198 + noise));
          raw[idx + 1] = Math.min(255, Math.max(0, 152 + noise));
          raw[idx + 2] = Math.min(255, Math.max(0, 124 + noise));
        } else if (inBody) {
          raw[idx] = Math.min(255, Math.max(0, 24 + noise));
          raw[idx + 1] = Math.min(255, Math.max(0, 118 + noise));
          raw[idx + 2] = Math.min(255, Math.max(0, 110 + noise));
        } else {
          raw[idx] = Math.min(255, Math.max(0, 238 + (noise % 5)));
          raw[idx + 1] = Math.min(255, Math.max(0, 244 + (noise % 5)));
          raw[idx + 2] = Math.min(255, Math.max(0, 248 + (noise % 5)));
        }
        raw[idx + 3] = 255;
      } else {
        // Fictional student/sample ID card graphic (clearly marked SAMPLE / NON-GOV)
        const border = x < 8 || y < 8 || x >= width - 8 || y >= height - 8;
        const header = y < height * 0.22;
        const stripe = y > height * 0.78 && y < height * 0.84;
        if (border || header) {
          raw[idx] = 20;
          raw[idx + 1] = 33;
          raw[idx + 2] = 43;
        } else if (stripe) {
          raw[idx] = 15;
          raw[idx + 1] = 118;
          raw[idx + 2] = 110;
        } else {
          raw[idx] = 250;
          raw[idx + 1] = 248;
          raw[idx + 2] = 245;
        }
        raw[idx + 3] = 255;
      }
    }
  }

  // Build zlib stream with uncompressed DEFLATE blocks (max 65535 bytes per block)
  const maxBlock = 65535;
  const blockCount = Math.ceil(raw.length / maxBlock);
  const zlibLen = 2 + raw.length + blockCount * 5 + 4;
  const zlib = new Uint8Array(zlibLen);
  zlib[0] = 0x78;
  zlib[1] = 0x01;
  let offset = 2;
  for (let i = 0; i < blockCount; i += 1) {
    const start = i * maxBlock;
    const end = Math.min(raw.length, start + maxBlock);
    const len = end - start;
    const isFinal = i === blockCount - 1;
    zlib[offset] = isFinal ? 0x01 : 0x00;
    zlib[offset + 1] = len & 0xff;
    zlib[offset + 2] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    zlib[offset + 3] = nlen & 0xff;
    zlib[offset + 4] = (nlen >>> 8) & 0xff;
    zlib.set(raw.subarray(start, end), offset + 5);
    offset += 5 + len;
  }
  const adler = adler32(raw);
  const zlibView = new DataView(zlib.buffer);
  zlibView.setUint32(offset, adler, false);

  const chunks = [
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', zlib),
    makePngChunk('IEND', new Uint8Array(0)),
  ];
  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/**
 * Generates a syntactically valid PDF document.
 * If exactByteSize is supplied (and >= base size), pads safely inside PDF comment lines.
 */
export function createSyntheticPdf(title: string, bodyLine: string, exactByteSize?: number): Uint8Array {
  const safeTitle = title.replace(/[()\\]/g, '');
  const safeBody = bodyLine.replace(/[()\\]/g, '');
  const streamContent = `BT\n/F1 14 Tf\n72 720 Td\n(${safeTitle}) Tj\n0 -24 Td\n(${safeBody}) Tj\nET\n`;

  const buildWithComment = (commentPad: string): Uint8Array => {
    const objs: string[] = [];
    objs.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    objs.push('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
    objs.push(
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    );
    objs.push(`4 0 obj\n<< /Length ${streamContent.length} >>\nstream\n${streamContent}endstream\nendobj\n`);
    objs.push('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');

    let pdf = `%PDF-1.4\n${commentPad ? `%${commentPad}\n` : ''}`;
    const offsets: number[] = [0];
    for (const obj of objs) {
      offsets.push(pdf.length);
      pdf += obj;
    }
    const xrefOffset = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n`;
    pdf += '0000000000 65535 f \n';
    for (let i = 1; i < offsets.length; i += 1) {
      pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    return encoder.encode(pdf);
  };

  const base = buildWithComment('');
  if (!exactByteSize || exactByteSize <= base.length) {
    return base;
  }

  // Exact byte adjustment: note xref offsets shift cleanly by pad length + 2 (`%` + `\n`).
  // Check whether increasing xref digits changes length (fixed point iteration).
  let padLen = exactByteSize - base.length - 2;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const candidate = buildWithComment('F'.repeat(Math.max(0, padLen)));
    const diff = exactByteSize - candidate.length;
    if (diff === 0) return candidate;
    padLen += diff;
  }
  return buildWithComment('F'.repeat(Math.max(0, padLen)));
}

export interface DemoBundle {
  profile: Profile;
  blobs: Record<string, { bytes: Uint8Array; mime: string; name: string }>;
  rules: LearnedRule[];
}

export function createDemoBundle(): DemoBundle {
  // 300x345 uncompressed RGBA PNG is ~414 KB (> 50 KB) so compression to <= 50 KB JPEG is visibly exercised
  const photoBytes = createSyntheticPng(300, 345, 'photo');
  const idBytes = createSyntheticPng(320, 200, 'id');
  const resumeBytes = createSyntheticPdf(
    'Asha Rao - Fictional Curriculum Vitae',
    'BTech IT 2026 | Example Institute | asha@example.org',
  );

  const profile: Profile = {
    version: CURRENT_VAULT_VERSION,
    person: {
      fullName: 'Asha Rao',
      firstName: 'Asha',
      middleName: '',
      lastName: 'Rao',
      email: 'asha@example.org',
      phone: '+919000000000',
      dob: '2003-04-09',
      gender: 'Female',
    },
    family: {
      fatherName: 'Vijay Rao',
      guardianName: '',
      motherName: 'Mira Rao',
      additionalContacts: [
        {
          id: 'contact-1',
          role: 'Emergency Contact',
          name: 'Leela Rao',
          phone: '+919000000001',
          email: 'leela@example.org',
        },
      ],
    },
    addresses: {
      current: {
        id: 'current',
        label: 'Current Address',
        line1: '12 Demo Road',
        line2: 'Shivaji Nagar',
        city: 'Pune',
        state: 'Maharashtra',
        postalCode: '411001',
        country: 'India',
      },
      permanent: {
        id: 'permanent',
        label: 'Permanent Address',
        line1: '45 Sample Lane',
        line2: 'Dharampeth',
        city: 'Nagpur',
        state: 'Maharashtra',
        postalCode: '440001',
        country: 'India',
      },
      additional: [],
    },
    education: [
      {
        id: 'degree1',
        level: 'Undergraduate',
        institution: 'Example Institute',
        boardOrUniversity: 'Savitribai Phule Pune University (Fictional)',
        degree: 'BTech',
        branch: 'IT',
        year: 2026,
        cgpa: '8.2',
        scale: 10,
        percentage: null,
        marksObtained: null,
        maxMarks: null,
        conversion: null,
      },
      {
        id: 'class12',
        level: 'Class XII',
        institution: 'Model Junior College (Fictional)',
        boardOrUniversity: 'Maharashtra State Board',
        degree: 'HSC',
        branch: 'Science',
        year: 2022,
        cgpa: null,
        scale: null,
        percentage: '89.40',
        marksObtained: '536',
        maxMarks: '600',
        conversion: null,
      },
      {
        id: 'class10',
        level: 'Class X',
        institution: 'Sunrise High School (Fictional)',
        boardOrUniversity: 'Maharashtra State Board',
        degree: 'SSC',
        branch: 'General',
        year: 2020,
        cgpa: null,
        scale: null,
        percentage: '92.60',
        marksObtained: '463',
        maxMarks: '500',
        conversion: null,
      },
    ],
    links: {
      linkedin: 'https://example.org/in/asha-rao-demo',
      github: 'https://example.org/github/asha-rao-demo',
      portfolio: 'https://example.org/asha-rao',
      extra: [],
    },
    customFacts: [
      {
        id: 'cf-1',
        label: 'Preferred Exam City',
        key: 'preferred_exam_city',
        value: 'Pune',
        dataType: 'text',
        subject: 'applicant',
        aliases: ['exam centre preference', 'test city', 'examination center', 'preferred exam city'],
      },
      {
        id: 'cf-2',
        label: 'Roll Number',
        key: 'roll_number',
        value: 'DEMO-ROLL-2026-042',
        dataType: 'text',
        subject: 'applicant',
        aliases: ['roll no', 'roll number', 'roll no.', 'exam roll number', 'college roll no', 'university roll no', 'रोल नंबर', 'अनुक्रमांक'],
      },
      {
        id: 'cf-3',
        label: 'Registration Number',
        key: 'registration_number',
        value: 'DEMO-REG-2026-1089',
        dataType: 'text',
        subject: 'applicant',
        aliases: ['registration number', 'reg no', 'registration no', 'reg number', 'application number', 'prn', 'prn number', 'पंजीकरण संख्या'],
      },
      {
        id: 'cf-4',
        label: 'Enrollment Number',
        key: 'enrollment_number',
        value: 'DEMO-ENR-2201042',
        dataType: 'text',
        subject: 'applicant',
        aliases: ['enrollment number', 'enrolment number', 'enrollment no', 'enrolment no', 'scholar number', 'student id number'],
      },
      {
        id: 'cf-5',
        label: 'Current Semester',
        key: 'current_semester',
        value: '6th Semester',
        dataType: 'text',
        subject: 'education',
        aliases: ['semester', 'current semester', 'year of study', 'study year', 'sem'],
      },
      {
        id: 'cf-6',
        label: 'Class Section / Division',
        key: 'class_section',
        value: 'A',
        dataType: 'text',
        subject: 'education',
        aliases: ['section', 'division', 'batch', 'class section'],
      },
      {
        id: 'cf-7',
        label: 'Nationality',
        key: 'nationality',
        value: 'Indian',
        dataType: 'text',
        subject: 'applicant',
        aliases: ['nationality', 'citizenship', 'राष्ट्रीयता'],
      },
      {
        id: 'cf-8',
        label: 'District',
        key: 'district',
        value: 'Pune',
        dataType: 'text',
        subject: 'address',
        aliases: ['district', 'dist', 'current district', 'जिला'],
      },
      {
        id: 'cf-9',
        label: 'Alternate Phone',
        key: 'alternate_phone',
        value: '+919000000002',
        dataType: 'phone',
        subject: 'applicant',
        aliases: ['alternate phone', 'alternate mobile', 'secondary phone', 'whatsapp number'],
      },
      {
        id: 'cf-10',
        label: 'Alternate Email',
        key: 'alternate_email',
        value: 'asha.alt@example.org',
        dataType: 'email',
        subject: 'applicant',
        aliases: ['alternate email', 'secondary email', 'college email'],
      },
      {
        id: 'cf-11',
        label: 'Technical Skills',
        key: 'skills',
        value: 'TypeScript, React, Python, SQL',
        dataType: 'text',
        subject: 'applicant',
        aliases: ['skills', 'technical skills', 'key skills', 'programming languages'],
      },
      {
        id: 'cf-12',
        label: 'Languages Known',
        key: 'languages_known',
        value: 'English, Hindi, Marathi',
        dataType: 'text',
        subject: 'applicant',
        aliases: ['languages known', 'languages', 'mother tongue'],
      },
      {
        id: 'cf-13',
        label: 'Blood Group',
        key: 'blood_group',
        value: 'O+',
        dataType: 'text',
        subject: 'applicant',
        aliases: ['blood group', 'blood type'],
      },
      {
        id: 'cf-14',
        label: 'Annual Family Income',
        key: 'family_income',
        value: '450000',
        dataType: 'number',
        subject: 'applicant',
        aliases: ['annual family income', 'family income', 'annual income'],
      },
      {
        id: 'cf-15',
        label: 'Short Bio / About',
        key: 'about_me',
        value: 'Final-year BTech IT student (fictional demo profile) passionate about accessible civic software.',
        dataType: 'text',
        subject: 'applicant',
        aliases: ['about yourself', 'short bio', 'bio', 'summary', 'introduce yourself'],
      },
    ],
    documents: [
      {
        id: 'doc-resume',
        kind: 'resume',
        label: 'Curriculum Vitae (Fictional)',
        blobId: 'demo-resume',
        mime: 'application/pdf',
        originalName: 'asha-rao-resume-fictional.pdf',
        byteSize: resumeBytes.length,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'doc-photo',
        kind: 'photo',
        label: 'Passport Photograph (Fictional)',
        blobId: 'demo-photo',
        mime: 'image/png',
        originalName: 'asha-rao-photo-fictional.png',
        byteSize: photoBytes.length,
        width: 300,
        height: 345,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'doc-id',
        kind: 'id',
        label: 'Sample Student ID Card (Fictional)',
        blobId: 'demo-id',
        mime: 'image/png',
        originalName: 'asha-rao-sample-id.png',
        byteSize: idBytes.length,
        width: 320,
        height: 200,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
  };

  return {
    profile,
    blobs: {
      'demo-resume': { bytes: resumeBytes, mime: 'application/pdf', name: 'asha-rao-resume-fictional.pdf' },
      'demo-photo': { bytes: photoBytes, mime: 'image/png', name: 'asha-rao-photo-fictional.png' },
      'demo-id': { bytes: idBytes, mime: 'image/png', name: 'asha-rao-sample-id.png' },
    },
    rules: [],
  };
}
