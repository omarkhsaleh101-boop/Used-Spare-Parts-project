// Dedicated minimal greyed-out technical SVG illustrations for each automotive part type.
// Rendered on a clean 400x300 neutral light-grey canvas with centered artwork inside the
// central 220x220 safe zone so both 4:3 cards and 1:1 square thumbnails frame cleanly.

const PART_SVG_ARTWORK = Object.freeze({
  headlight: `
    <!-- Sculpted car front headlight housing with projector optics, DRL bar, and subtle beam rays -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <path d="M106 178 C104 146 122 116 164 106 L254 96 C272 95 286 106 286 124 L276 172 C272 188 258 198 240 200 L126 198 C113 197 107 190 106 178 Z" fill="#E2E8F0"/>
      <path d="M122 178 C122 152 138 128 172 120 L250 112 C262 111 270 118 268 130 L260 166 C257 177 248 184 234 185 L134 184 C126 184 122 182 122 178 Z" fill="#F1F5F9" stroke="#94A3B8" stroke-width="2.5"/>
      <!-- Main low-beam projector lens -->
      <circle cx="174" cy="150" r="24" fill="#CBD5E1"/>
      <circle cx="174" cy="150" r="12" fill="#94A3B8" stroke="#64748B" stroke-width="2.5"/>
      <circle cx="170" cy="146" r="3" fill="#F8FAFC" stroke="none"/>
      <!-- Secondary high-beam reflector -->
      <circle cx="232" cy="146" r="18" fill="#CBD5E1"/>
      <circle cx="232" cy="146" r="8" fill="#F1F5F9" stroke="#64748B" stroke-width="2.5"/>
      <!-- Sleek LED DRL signature strip -->
      <path d="M128 182 L242 182 C254 182 262 174 266 160" stroke="#64748B" stroke-width="4.5"/>
      <!-- Subtle forward light beam rays -->
      <line x1="296" y1="126" x2="322" y2="118" stroke="#94A3B8" stroke-width="3"/>
      <line x1="298" y1="148" x2="328" y2="148" stroke="#94A3B8" stroke-width="3"/>
      <line x1="294" y1="170" x2="320" y2="178" stroke="#94A3B8" stroke-width="3"/>
    </g>
  `,

  taillight: `
    <!-- Wrap-around rear car tail lamp with layered LED brake bars -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <path d="M112 114 C112 104 120 98 134 98 L252 106 C276 108 290 124 290 148 C290 174 274 192 248 196 L126 198 C116 198 112 190 112 180 Z" fill="#E2E8F0"/>
      <!-- Upper LED signature C-bar -->
      <path d="M132 120 L246 124 C262 125 270 134 270 148 C270 162 260 172 244 174 L132 176" stroke="#64748B" stroke-width="5"/>
      <!-- Inner signal & reverse chambers -->
      <rect x="134" y="136" width="54" height="24" rx="5" fill="#CBD5E1" stroke="#94A3B8" stroke-width="2.5"/>
      <rect x="200" y="136" width="46" height="24" rx="5" fill="#F1F5F9" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="152" y1="136" x2="152" y2="160" stroke="#94A3B8" stroke-width="2"/>
      <line x1="170" y1="136" x2="170" y2="160" stroke="#94A3B8" stroke-width="2"/>
    </g>
  `,

  foglight: `
    <!-- Recessed circular front fog lamp assembly -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="186" cy="150" r="56" fill="#E2E8F0"/>
      <circle cx="186" cy="150" r="42" fill="#F1F5F9" stroke="#94A3B8" stroke-width="3"/>
      <circle cx="186" cy="150" r="22" fill="#CBD5E1"/>
      <circle cx="180" cy="144" r="5" fill="#F8FAFC" stroke="none"/>
      <!-- Mounting tabs -->
      <circle cx="142" cy="108" r="4" fill="#94A3B8" stroke="none"/>
      <circle cx="230" cy="108" r="4" fill="#94A3B8" stroke="none"/>
      <circle cx="142" cy="192" r="4" fill="#94A3B8" stroke="none"/>
      <circle cx="230" cy="192" r="4" fill="#94A3B8" stroke="none"/>
      <!-- Low fog beam waves -->
      <path d="M256 132 L286 136 M258 150 L292 154 M256 168 L286 172" stroke="#94A3B8" stroke-width="3"/>
      <path d="M270 124 C266 136 274 146 270 158 C266 168 274 176 270 182" stroke="#CBD5E1" stroke-width="2.5"/>
    </g>
  `,

  engine: `
    <!-- Automotive engine block silhouette with cylinder head, cap, and pulley -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Oil cap & valve cover -->
      <rect x="166" y="88" width="58" height="14" rx="4" fill="#CBD5E1"/>
      <line x1="195" y1="102" x2="195" y2="114"/>
      <rect x="140" y="114" width="114" height="24" rx="6" fill="#CBD5E1"/>
      <!-- Main engine block -->
      <path d="M132 138 L262 138 L272 156 L272 192 L252 204 L148 204 L132 190 Z" fill="#E2E8F0"/>
      <!-- Left flywheel / starter flange -->
      <rect x="112" y="148" width="20" height="40" rx="4" fill="#CBD5E1"/>
      <!-- Right cooling / accessory pulley -->
      <rect x="272" y="152" width="16" height="32" rx="4" fill="#CBD5E1"/>
      <line x1="288" y1="142" x2="288" y2="194" stroke-width="5"/>
      <!-- Cylinder head ribs -->
      <line x1="158" y1="126" x2="158" y2="126" stroke-width="5"/>
      <line x1="184" y1="126" x2="184" y2="126" stroke-width="5"/>
      <line x1="210" y1="126" x2="210" y2="126" stroke-width="5"/>
      <line x1="236" y1="126" x2="236" y2="126" stroke-width="5"/>
      <!-- Oil sump pan -->
      <path d="M154 204 L246 204 L238 220 L162 220 Z" fill="#CBD5E1"/>
      <!-- Block structural cross -->
      <line x1="164" y1="158" x2="236" y2="158" stroke="#94A3B8" stroke-width="3"/>
      <line x1="164" y1="176" x2="236" y2="176" stroke="#94A3B8" stroke-width="3"/>
    </g>
  `,

  turbo: `
    <!-- Snail-shell turbocharger compressor housing with impeller blades -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Outlet duct -->
      <path d="M210 92 L274 92 L274 128 L244 128" fill="#E2E8F0"/>
      <rect x="274" y="86" width="12" height="48" rx="3" fill="#CBD5E1"/>
      <!-- Main spiral housing -->
      <circle cx="192" cy="156" r="64" fill="#E2E8F0"/>
      <!-- Center air inlet & impeller -->
      <circle cx="192" cy="156" r="34" fill="#F1F5F9"/>
      <circle cx="192" cy="156" r="10" fill="#94A3B8"/>
      <!-- Curved compressor vanes -->
      <path d="M192 122 C202 134 202 142 198 148" stroke="#64748B" stroke-width="3"/>
      <path d="M226 156 C214 166 206 166 200 162" stroke="#64748B" stroke-width="3"/>
      <path d="M192 190 C182 178 182 170 186 164" stroke="#64748B" stroke-width="3"/>
      <path d="M158 156 C170 146 178 146 184 150" stroke="#64748B" stroke-width="3"/>
      <path d="M216 132 C214 144 208 148 201 151" stroke="#94A3B8" stroke-width="2.5"/>
      <path d="M168 180 C170 168 176 164 183 161" stroke="#94A3B8" stroke-width="2.5"/>
    </g>
  `,

  'spark-plug': `
    <!-- Precision angled spark plug with ceramic ribs, hex nut, threads, and electrode -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" transform="rotate(35 200 150)">
      <!-- Terminal stud -->
      <rect x="193" y="64" width="14" height="18" rx="3" fill="#CBD5E1"/>
      <!-- Ribbed ceramic insulator -->
      <rect x="184" y="82" width="32" height="52" rx="6" fill="#F1F5F9"/>
      <line x1="184" y1="95" x2="216" y2="95" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="184" y1="107" x2="216" y2="107" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="184" y1="119" x2="216" y2="119" stroke="#94A3B8" stroke-width="2.5"/>
      <!-- Hex shell -->
      <rect x="176" y="134" width="48" height="24" rx="4" fill="#CBD5E1"/>
      <line x1="190" y1="134" x2="190" y2="158" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="210" y1="134" x2="210" y2="158" stroke="#94A3B8" stroke-width="2.5"/>
      <!-- Threaded barrel -->
      <rect x="186" y="158" width="28" height="44" rx="3" fill="#E2E8F0"/>
      <line x1="186" y1="170" x2="214" y2="170" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="186" y1="180" x2="214" y2="180" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="186" y1="190" x2="214" y2="190" stroke="#94A3B8" stroke-width="2.5"/>
      <!-- Center & ground electrode -->
      <line x1="200" y1="202" x2="200" y2="214" stroke-width="4"/>
      <path d="M210 202 L210 222 L196 222" stroke-width="4"/>
    </g>
  `,

  pump: `
    <!-- Mechanical automotive pump with volute housing, mounting bolts, and pipe ports -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Top discharge pipe -->
      <rect x="184" y="76" width="32" height="28" rx="4" fill="#CBD5E1"/>
      <line x1="176" y1="76" x2="224" y2="76" stroke-width="5"/>
      <!-- Side intake pipe -->
      <rect x="112" y="138" width="30" height="28" rx="4" fill="#CBD5E1"/>
      <line x1="112" y1="130" x2="112" y2="174" stroke-width="5"/>
      <!-- Main pump housing -->
      <circle cx="204" cy="156" r="56" fill="#E2E8F0"/>
      <circle cx="204" cy="156" r="36" fill="#F1F5F9" stroke="#94A3B8" stroke-width="2.5"/>
      <!-- Impeller hub & blades -->
      <circle cx="204" cy="156" r="12" fill="#CBD5E1"/>
      <line x1="204" y1="126" x2="204" y2="144"/>
      <line x1="204" y1="168" x2="204" y2="186"/>
      <line x1="174" y1="156" x2="192" y2="156"/>
      <line x1="216" y1="156" x2="234" y2="156"/>
      <!-- Flange bolts -->
      <circle cx="164" cy="116" r="3.5" fill="#64748B" stroke="none"/>
      <circle cx="244" cy="116" r="3.5" fill="#64748B" stroke="none"/>
      <circle cx="164" cy="196" r="3.5" fill="#64748B" stroke="none"/>
      <circle cx="244" cy="196" r="3.5" fill="#64748B" stroke="none"/>
    </g>
  `,

  'timing-belt': `
    <!-- Toothed timing belt wrapped around cam & crank pulleys with tensioner -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Outer belt loop -->
      <path d="M136 108 A38 38 0 0 1 206 104 L268 144 A30 30 0 0 1 252 198 L166 212 A34 34 0 0 1 130 178 Z" fill="#E2E8F0" stroke="#64748B" stroke-width="5"/>
      <!-- Upper-left cam sprocket -->
      <circle cx="168" cy="120" r="28" fill="#F1F5F9"/>
      <circle cx="168" cy="120" r="11" fill="#CBD5E1"/>
      <line x1="168" y1="96" x2="168" y2="109" stroke="#94A3B8" stroke-width="3"/>
      <line x1="168" y1="131" x2="168" y2="144" stroke="#94A3B8" stroke-width="3"/>
      <line x1="144" y1="120" x2="157" y2="120" stroke="#94A3B8" stroke-width="3"/>
      <line x1="179" y1="120" x2="192" y2="120" stroke="#94A3B8" stroke-width="3"/>
      <!-- Right pulley -->
      <circle cx="250" cy="168" r="22" fill="#F1F5F9"/>
      <circle cx="250" cy="168" r="8" fill="#CBD5E1"/>
      <!-- Bottom-left crank sprocket -->
      <circle cx="162" cy="182" r="20" fill="#F1F5F9"/>
      <circle cx="162" cy="182" r="7" fill="#CBD5E1"/>
    </g>
  `,

  'shock-absorber': `
    <!-- Coilover shock absorber strut with helical coil spring -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Top mount & stud -->
      <line x1="200" y1="68" x2="200" y2="86" stroke-width="5"/>
      <rect x="172" y="86" width="56" height="12" rx="4" fill="#CBD5E1"/>
      <!-- Inner piston rod -->
      <rect x="193" y="98" width="14" height="58" fill="#E2E8F0"/>
      <!-- Helical coil spring -->
      <path d="M174 106 L226 116 L174 128 L226 138 L174 150 L226 160 L174 170" stroke="#64748B" stroke-width="4.5"/>
      <!-- Lower damper body -->
      <rect x="184" y="170" width="32" height="42" rx="4" fill="#CBD5E1"/>
      <line x1="172" y1="170" x2="228" y2="170" stroke-width="4"/>
      <!-- Lower mounting bushing eye -->
      <circle cx="200" cy="224" r="12" fill="#E2E8F0"/>
      <circle cx="200" cy="224" r="5" fill="#94A3B8" stroke="none"/>
    </g>
  `,

  'steering-rack': `
    <!-- Power steering rack & pinion with ribbed bellows and tie-rod ends -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Pinion steering column input -->
      <path d="M158 104 L174 134 L190 134 L174 104 Z" fill="#CBD5E1"/>
      <line x1="154" y1="104" x2="178" y2="104" stroke-width="5"/>
      <!-- Main rack cylinder -->
      <rect x="148" y="138" width="104" height="24" rx="6" fill="#E2E8F0"/>
      <!-- Left ribbed rubber boot -->
      <path d="M114 142 L148 138 L148 162 L114 158 Z" fill="#CBD5E1"/>
      <line x1="126" y1="141" x2="126" y2="159" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="137" y1="140" x2="137" y2="160" stroke="#94A3B8" stroke-width="2.5"/>
      <!-- Right ribbed rubber boot -->
      <path d="M252 138 L286 142 L286 158 L252 162 Z" fill="#CBD5E1"/>
      <line x1="263" y1="140" x2="263" y2="160" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="274" y1="141" x2="274" y2="159" stroke="#94A3B8" stroke-width="2.5"/>
      <!-- Outer tie rod ends -->
      <line x1="94" y1="150" x2="114" y2="150" stroke-width="4.5"/>
      <circle cx="90" cy="150" r="8" fill="#E2E8F0"/>
      <line x1="286" y1="150" x2="306" y2="150" stroke-width="4.5"/>
      <circle cx="310" cy="150" r="8" fill="#E2E8F0"/>
      <!-- Mounting clamps -->
      <rect x="166" y="162" width="14" height="12" rx="2" fill="#CBD5E1"/>
      <rect x="220" y="162" width="14" height="12" rx="2" fill="#CBD5E1"/>
    </g>
  `,

  'wheel-bearing': `
    <!-- Precision wheel hub ball bearing -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="200" cy="150" r="68" fill="#E2E8F0"/>
      <circle cx="200" cy="150" r="54" fill="#F1F5F9" stroke="#94A3B8" stroke-width="2.5"/>
      <circle cx="200" cy="150" r="32" fill="#E2E8F0"/>
      <circle cx="200" cy="150" r="20" fill="#F4F5F7"/>
      <!-- 8 steel bearing balls -->
      <circle cx="200" cy="107" r="7.5" fill="#CBD5E1"/>
      <circle cx="200" cy="193" r="7.5" fill="#CBD5E1"/>
      <circle cx="157" cy="150" r="7.5" fill="#CBD5E1"/>
      <circle cx="243" cy="150" r="7.5" fill="#CBD5E1"/>
      <circle cx="169.6" cy="119.6" r="7.5" fill="#CBD5E1"/>
      <circle cx="230.4" cy="119.6" r="7.5" fill="#CBD5E1"/>
      <circle cx="169.6" cy="180.4" r="7.5" fill="#CBD5E1"/>
      <circle cx="230.4" cy="180.4" r="7.5" fill="#CBD5E1"/>
    </g>
  `,

  'brake-disc': `
    <!-- Ventilated slotted brake rotor disc with caliper -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="188" cy="150" r="66" fill="#E2E8F0"/>
      <circle cx="188" cy="150" r="30" fill="#CBD5E1"/>
      <circle cx="188" cy="150" r="14" fill="#F4F5F7"/>
      <!-- 5 lug holes -->
      <circle cx="188" cy="128" r="3" fill="#64748B" stroke="none"/>
      <circle cx="209" cy="143" r="3" fill="#64748B" stroke="none"/>
      <circle cx="201" cy="168" r="3" fill="#64748B" stroke="none"/>
      <circle cx="175" cy="168" r="3" fill="#64748B" stroke="none"/>
      <circle cx="167" cy="143" r="3" fill="#64748B" stroke="none"/>
      <!-- Slotted cooling grooves -->
      <line x1="146" y1="118" x2="160" y2="130" stroke="#94A3B8" stroke-width="3"/>
      <line x1="136" y1="168" x2="152" y2="162" stroke="#94A3B8" stroke-width="3"/>
      <line x1="186" y1="204" x2="188" y2="188" stroke="#94A3B8" stroke-width="3"/>
      <!-- Clamped brake caliper on right -->
      <path d="M226 102 C252 114 266 134 266 156 C266 176 254 192 234 202 L218 186 C230 178 238 166 238 152 C238 138 230 126 216 118 Z" fill="#CBD5E1"/>
      <line x1="242" y1="136" x2="254" y2="136" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="244" y1="154" x2="256" y2="154" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="240" y1="172" x2="252" y2="172" stroke="#94A3B8" stroke-width="2.5"/>
    </g>
  `,

  'brake-pads': `
    <!-- Pair of curved friction brake pads with backing ears -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Top brake pad -->
      <path d="M126 124 C150 96 250 96 274 124 L264 146 C244 126 156 126 136 146 Z" fill="#E2E8F0"/>
      <line x1="200" y1="106" x2="200" y2="130" stroke="#94A3B8" stroke-width="3"/>
      <!-- Bottom brake pad -->
      <path d="M126 184 C150 156 250 156 274 184 L264 206 C244 186 156 186 136 206 Z" fill="#CBD5E1"/>
      <line x1="200" y1="166" x2="200" y2="190" stroke="#94A3B8" stroke-width="3"/>
    </g>
  `,

  'oil-bottle': `
    <!-- Minimalist motor oil jug with angled spout, handle cutout, and oil drop -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Cap & neck -->
      <rect x="218" y="76" width="26" height="14" rx="3" fill="#CBD5E1"/>
      <!-- Jug body -->
      <path d="M150 112 L212 90 L248 90 L248 214 C248 220 243 224 236 224 L152 224 C145 224 140 220 140 214 L140 124 C140 118 144 114 150 112 Z" fill="#E2E8F0"/>
      <!-- Handle cutout -->
      <path d="M158 124 L182 116 L182 146 L158 146 Z" fill="#F4F5F7"/>
      <!-- Oil drop emblem -->
      <path d="M204 144 C204 144 222 168 222 180 C222 190 214 198 204 198 C194 198 186 190 186 180 C186 168 204 144 204 144 Z" fill="#CBD5E1"/>
    </g>
  `,

  filter: `
    <!-- Cylindrical pleated oil/air filter cartridge -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Top oval gasket -->
      <ellipse cx="200" cy="100" rx="48" ry="16" fill="#CBD5E1"/>
      <ellipse cx="200" cy="100" rx="20" ry="6" fill="#F4F5F7"/>
      <!-- Filter body -->
      <path d="M152 100 L152 198 C152 208 173 216 200 216 C227 216 248 208 248 198 L248 100" fill="#E2E8F0"/>
      <!-- Vertical pleats -->
      <line x1="168" y1="115" x2="168" y2="208" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="184" y1="117" x2="184" y2="213" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="200" y1="118" x2="200" y2="215" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="216" y1="117" x2="216" y2="213" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="232" y1="115" x2="232" y2="208" stroke="#94A3B8" stroke-width="2.5"/>
    </g>
  `,

  'ac-compressor': `
    <!-- Automotive A/C compressor with clutch pulley and top refrigerant ports -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Refrigerant manifold ports -->
      <rect x="196" y="88" width="44" height="22" rx="4" fill="#CBD5E1"/>
      <line x1="208" y1="88" x2="208" y2="76"/>
      <line x1="228" y1="88" x2="228" y2="76"/>
      <!-- Compressor main cylinder -->
      <rect x="164" y="110" width="112" height="84" rx="14" fill="#E2E8F0"/>
      <!-- Grooved clutch pulley on left -->
      <rect x="124" y="118" width="40" height="68" rx="6" fill="#CBD5E1"/>
      <line x1="136" y1="118" x2="136" y2="186" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="148" y1="118" x2="148" y2="186" stroke="#94A3B8" stroke-width="2.5"/>
      <!-- Cooling ribs on body -->
      <line x1="186" y1="128" x2="254" y2="128" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="186" y1="152" x2="254" y2="152" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="186" y1="176" x2="254" y2="176" stroke="#94A3B8" stroke-width="2.5"/>
      <!-- Mounting feet -->
      <rect x="180" y="194" width="18" height="16" rx="3" fill="#CBD5E1"/>
      <rect x="242" y="194" width="18" height="16" rx="3" fill="#CBD5E1"/>
    </g>
  `,

  radiator: `
    <!-- Finned aluminum automotive radiator with pressure cap and hose necks -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Pressure cap -->
      <rect x="234" y="84" width="26" height="14" rx="3" fill="#CBD5E1"/>
      <!-- Top & bottom header tanks -->
      <rect x="116" y="98" width="168" height="18" rx="4" fill="#CBD5E1"/>
      <rect x="116" y="192" width="168" height="18" rx="4" fill="#CBD5E1"/>
      <!-- Core frame -->
      <rect x="122" y="116" width="156" height="76" fill="#E2E8F0"/>
      <!-- Horizontal cooling fin rows -->
      <line x1="130" y1="130" x2="270" y2="130" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="130" y1="144" x2="270" y2="144" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="130" y1="158" x2="270" y2="158" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="130" y1="172" x2="270" y2="172" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="130" y1="184" x2="270" y2="184" stroke="#94A3B8" stroke-width="2.5"/>
      <!-- Hose stubs -->
      <rect x="100" y="102" width="16" height="12" rx="2" fill="#CBD5E1"/>
      <rect x="284" y="195" width="16" height="12" rx="2" fill="#CBD5E1"/>
    </g>
  `,

  'cooling-fan': `
    <!-- Electric radiator cooling fan with shroud and swept blades -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <rect x="128" y="82" width="144" height="136" rx="16" fill="#E2E8F0"/>
      <circle cx="200" cy="150" r="54" fill="#F1F5F9"/>
      <!-- 6 swept blades -->
      <path d="M200 132 C206 112 220 102 226 106 C220 120 214 130 208 136" fill="#CBD5E1"/>
      <path d="M216 142 C236 138 248 148 248 156 C234 156 224 156 216 154" fill="#CBD5E1"/>
      <path d="M212 162 C226 176 224 192 216 196 C208 186 204 176 202 166" fill="#CBD5E1"/>
      <path d="M196 168 C190 188 176 198 170 194 C176 180 182 170 188 164" fill="#CBD5E1"/>
      <path d="M184 158 C164 162 152 152 152 144 C166 144 176 144 184 146" fill="#CBD5E1"/>
      <path d="M188 138 C174 124 176 108 184 104 C192 114 196 124 198 134" fill="#CBD5E1"/>
      <!-- Center motor hub -->
      <circle cx="200" cy="150" r="18" fill="#CBD5E1"/>
      <circle cx="200" cy="150" r="6" fill="#64748B" stroke="none"/>
    </g>
  `,

  alternator: `
    <!-- Cast-aluminum alternator with vented housing and ribbed pulley -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Mounting lugs -->
      <circle cx="200" cy="86" r="9" fill="#CBD5E1"/>
      <circle cx="200" cy="214" r="9" fill="#CBD5E1"/>
      <!-- Main circular stator body -->
      <circle cx="200" cy="150" r="56" fill="#E2E8F0"/>
      <!-- Cooling vent slots -->
      <path d="M168 118 L180 128 M232 118 L220 128 M168 182 L180 172 M232 182 L220 172" stroke="#94A3B8" stroke-width="3.5"/>
      <path d="M156 150 L170 150 M230 150 L244 150" stroke="#94A3B8" stroke-width="3.5"/>
      <!-- Front pulley -->
      <circle cx="200" cy="150" r="24" fill="#CBD5E1"/>
      <circle cx="200" cy="150" r="9" fill="#F1F5F9"/>
    </g>
  `,

  electrical: `
    <!-- Automotive relay / fuse block with terminal blades -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <rect x="136" y="96" width="128" height="92" rx="10" fill="#E2E8F0"/>
      <!-- Internal fuse slots -->
      <rect x="152" y="114" width="24" height="34" rx="4" fill="#CBD5E1"/>
      <rect x="188" y="114" width="24" height="34" rx="4" fill="#CBD5E1"/>
      <rect x="224" y="114" width="24" height="34" rx="4" fill="#CBD5E1"/>
      <line x1="152" y1="164" x2="248" y2="164" stroke="#94A3B8" stroke-width="3"/>
      <!-- Bottom metal connector blades -->
      <rect x="158" y="188" width="12" height="24" rx="2" fill="#CBD5E1"/>
      <rect x="194" y="188" width="12" height="24" rx="2" fill="#CBD5E1"/>
      <rect x="230" y="188" width="12" height="24" rx="2" fill="#CBD5E1"/>
    </g>
  `,

  battery: `
    <!-- 12V car battery box with terminals and monochrome bolt mark -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Positive & negative terminal posts -->
      <rect x="142" y="90" width="24" height="16" rx="3" fill="#CBD5E1"/>
      <rect x="234" y="90" width="24" height="16" rx="3" fill="#CBD5E1"/>
      <!-- Battery lid & body -->
      <rect x="118" y="106" width="164" height="20" rx="5" fill="#CBD5E1"/>
      <rect x="124" y="126" width="152" height="88" rx="8" fill="#E2E8F0"/>
      <!-- + and - polarity marks -->
      <line x1="146" y1="148" x2="162" y2="148" stroke-width="3.5"/>
      <line x1="154" y1="140" x2="154" y2="156" stroke-width="3.5"/>
      <line x1="238" y1="148" x2="254" y2="148" stroke-width="3.5"/>
      <!-- Minimal lightning bolt -->
      <path d="M204 146 L190 172 L202 172 L196 196 L212 168 L200 168 Z" fill="#CBD5E1" stroke="#64748B" stroke-width="3"/>
    </g>
  `,

  'ecu-sensor': `
    <!-- Ribbed automotive ECU control unit with harness connector pins -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Side mounting ears -->
      <rect x="114" y="112" width="18" height="20" rx="4" fill="#CBD5E1"/>
      <rect x="114" y="168" width="18" height="20" rx="4" fill="#CBD5E1"/>
      <rect x="268" y="112" width="18" height="20" rx="4" fill="#CBD5E1"/>
      <rect x="268" y="168" width="18" height="20" rx="4" fill="#CBD5E1"/>
      <!-- Main aluminum housing -->
      <rect x="132" y="94" width="136" height="112" rx="10" fill="#E2E8F0"/>
      <!-- Heat-sink cooling ribs & microchip -->
      <rect x="168" y="118" width="64" height="44" rx="6" fill="#CBD5E1"/>
      <line x1="184" y1="108" x2="184" y2="118" stroke="#94A3B8" stroke-width="3"/>
      <line x1="200" y1="108" x2="200" y2="118" stroke="#94A3B8" stroke-width="3"/>
      <line x1="216" y1="108" x2="216" y2="118" stroke="#94A3B8" stroke-width="3"/>
      <!-- Multi-pin harness header at bottom -->
      <rect x="156" y="178" width="88" height="16" rx="3" fill="#F1F5F9" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="172" y1="182" x2="172" y2="190" stroke="#64748B" stroke-width="3"/>
      <line x1="186" y1="182" x2="186" y2="190" stroke="#64748B" stroke-width="3"/>
      <line x1="200" y1="182" x2="200" y2="190" stroke="#64748B" stroke-width="3"/>
      <line x1="214" y1="182" x2="214" y2="190" stroke="#64748B" stroke-width="3"/>
      <line x1="228" y1="182" x2="228" y2="190" stroke="#64748B" stroke-width="3"/>
    </g>
  `,

  bumper: `
    <!-- Sculpted front car bumper fascia with lower grille & fog recesses -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <path d="M98 134 C104 114 120 108 148 108 L252 108 C280 108 296 114 302 134 L306 174 C306 186 296 194 282 194 L118 194 C104 194 94 186 94 174 Z" fill="#E2E8F0"/>
      <!-- Center lower air intake grille -->
      <path d="M150 144 L250 144 L242 180 L158 180 Z" fill="#CBD5E1"/>
      <line x1="156" y1="156" x2="244" y2="156" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="158" y1="168" x2="242" y2="168" stroke="#94A3B8" stroke-width="2.5"/>
      <!-- Side fog-light recesses -->
      <rect x="112" y="150" width="24" height="22" rx="6" fill="#F1F5F9" stroke="#94A3B8" stroke-width="2.5"/>
      <rect x="264" y="150" width="24" height="22" rx="6" fill="#F1F5F9" stroke="#94A3B8" stroke-width="2.5"/>
      <!-- License plate contour -->
      <rect x="176" y="118" width="48" height="16" rx="3" fill="#F1F5F9" stroke="#94A3B8" stroke-width="2.5"/>
    </g>
  `,

  'car-body': `
    <!-- Automotive car door & body panel silhouette -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <path d="M126 150 L166 94 C172 88 180 86 190 86 L268 86 C276 86 280 92 280 100 L280 202 C280 210 274 214 264 214 L132 214 C122 214 118 208 118 198 L118 164 C118 158 121 154 126 150 Z" fill="#E2E8F0"/>
      <!-- Window cutout -->
      <path d="M144 148 L174 104 L264 104 L264 148 Z" fill="#F4F5F7"/>
      <!-- Door handle & lower body crease -->
      <rect x="234" y="162" width="26" height="8" rx="4" fill="#CBD5E1"/>
      <line x1="134" y1="194" x2="266" y2="194" stroke="#94A3B8" stroke-width="3"/>
    </g>
  `,

  'side-mirror': `
    <!-- Aerodynamic side-view wing mirror assembly -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Mounting base triangle -->
      <path d="M108 196 L128 158 L142 164 L132 196 Z" fill="#CBD5E1"/>
      <!-- Mirror arm -->
      <path d="M132 166 L154 156 L160 172 L136 180 Z" fill="#CBD5E1"/>
      <!-- Mirror housing -->
      <path d="M150 132 C154 106 178 96 226 98 C264 100 288 116 288 142 C288 168 266 184 232 184 L164 184 C150 184 146 160 150 132 Z" fill="#E2E8F0"/>
      <!-- Glass reflection bevel -->
      <path d="M164 134 C168 116 184 110 224 112 C254 113 272 124 272 142 C272 158 256 170 228 170 L172 170 C162 170 162 154 164 134 Z" fill="#F1F5F9" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="184" y1="156" x2="206" y2="124" stroke="#CBD5E1" stroke-width="3.5"/>
      <line x1="202" y1="158" x2="220" y2="132" stroke="#CBD5E1" stroke-width="2.5"/>
    </g>
  `,

  windshield: `
    <!-- Curved car windshield glass pane with subtle reflection & wiper -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <path d="M132 104 C168 94 232 94 268 104 L294 192 C242 204 158 204 106 192 Z" fill="#E2E8F0"/>
      <!-- Inner ceramic frit border -->
      <path d="M142 114 C174 106 226 106 258 114 L278 182 C236 192 164 192 122 182 Z" fill="#F1F5F9" stroke="#94A3B8" stroke-width="2"/>
      <!-- Diagonal glass reflections -->
      <line x1="158" y1="168" x2="188" y2="126" stroke="#CBD5E1" stroke-width="4"/>
      <line x1="178" y1="170" x2="202" y2="136" stroke="#CBD5E1" stroke-width="2.5"/>
      <!-- Rearview mirror mount dot -->
      <rect x="190" y="114" width="20" height="8" rx="3" fill="#CBD5E1" stroke="none"/>
      <!-- Wiper arm at base -->
      <path d="M142 186 L222 162" stroke="#64748B" stroke-width="4"/>
      <circle cx="142" cy="186" r="4" fill="#64748B" stroke="none"/>
    </g>
  `,

  'wheel-tire': `
    <!-- 5-spoke alloy rim inside treaded car tire -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="200" cy="150" r="68" fill="#CBD5E1"/>
      <circle cx="200" cy="150" r="48" fill="#F1F5F9"/>
      <circle cx="200" cy="150" r="14" fill="#E2E8F0"/>
      <!-- 5 alloy spokes -->
      <line x1="200" y1="102" x2="200" y2="136" stroke-width="7"/>
      <line x1="245" y1="135" x2="213" y2="146" stroke-width="7"/>
      <line x1="228" y1="189" x2="208" y2="161" stroke-width="7"/>
      <line x1="172" y1="189" x2="192" y2="161" stroke-width="7"/>
      <line x1="155" y1="135" x2="187" y2="146" stroke-width="7"/>
      <circle cx="200" cy="150" r="5" fill="#64748B" stroke="none"/>
    </g>
  `,

  'car-key': `
    <!-- Modern remote car key fob with flip blade -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" transform="rotate(-25 200 150)">
      <!-- Key blade -->
      <path d="M192 66 L208 66 L208 118 L192 118 Z" fill="#CBD5E1"/>
      <line x1="200" y1="74" x2="200" y2="108" stroke="#94A3B8" stroke-width="2.5"/>
      <!-- Remote fob body -->
      <rect x="172" y="118" width="56" height="104" rx="18" fill="#E2E8F0"/>
      <!-- 3 embossed fob buttons -->
      <rect x="184" y="136" width="32" height="16" rx="5" fill="#F1F5F9" stroke="#94A3B8" stroke-width="2.5"/>
      <rect x="184" y="160" width="32" height="16" rx="5" fill="#F1F5F9" stroke="#94A3B8" stroke-width="2.5"/>
      <rect x="184" y="184" width="32" height="16" rx="5" fill="#F1F5F9" stroke="#94A3B8" stroke-width="2.5"/>
      <!-- Keyring eyelet -->
      <circle cx="200" cy="212" r="4" fill="#94A3B8" stroke="none"/>
    </g>
  `,

  gearbox: `
    <!-- Automotive gearbox / transmission housing with bellhousing & shaft -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Bellhousing -->
      <path d="M114 106 C114 98 122 94 134 94 L164 108 L164 192 L134 206 C122 206 114 202 114 194 Z" fill="#CBD5E1"/>
      <!-- Main ribbed gearbox casing -->
      <path d="M164 114 L244 120 L256 134 L256 172 L244 184 L164 188 Z" fill="#E2E8F0"/>
      <!-- Output tailshaft -->
      <rect x="256" y="140" width="32" height="22" rx="4" fill="#CBD5E1"/>
      <line x1="288" y1="146" x2="296" y2="146"/>
      <line x1="288" y1="156" x2="296" y2="156"/>
      <!-- Structural case ribs -->
      <line x1="184" y1="126" x2="184" y2="176" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="206" y1="128" x2="206" y2="174" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="228" y1="130" x2="228" y2="172" stroke="#94A3B8" stroke-width="2.5"/>
      <!-- Top shifter tower -->
      <rect x="188" y="96" width="28" height="18" rx="4" fill="#CBD5E1"/>
    </g>
  `,

  exhaust: `
    <!-- Automotive exhaust muffler silencer with curved inlet and tailpipe -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Inlet pipe -->
      <path d="M100 184 L126 184 C138 184 144 176 144 164 L144 156 L160 156" stroke-width="8"/>
      <!-- Muffler canister -->
      <rect x="160" y="124" width="96" height="62" rx="18" fill="#E2E8F0"/>
      <line x1="184" y1="124" x2="184" y2="186" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="232" y1="124" x2="232" y2="186" stroke="#94A3B8" stroke-width="2.5"/>
      <!-- Exhaust tip -->
      <path d="M256 146 L296 146 L302 162 L256 162 Z" fill="#CBD5E1"/>
      <!-- Hanging brackets -->
      <path d="M196 124 L196 106 L216 106" stroke="#94A3B8" stroke-width="3"/>
    </g>
  `,

  interior: `
    <!-- 3-spoke automotive steering wheel & cabin interior -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Outer rim -->
      <circle cx="200" cy="150" r="64" stroke-width="11" stroke="#CBD5E1"/>
      <circle cx="200" cy="150" r="64" stroke-width="4"/>
      <circle cx="200" cy="150" r="52" stroke-width="2.5" stroke="#94A3B8"/>
      <!-- Spokes -->
      <path d="M148 144 L178 144 L182 160 L150 156" fill="#E2E8F0"/>
      <path d="M252 144 L222 144 L218 160 L250 156" fill="#E2E8F0"/>
      <path d="M192 170 L192 202 L208 202 L208 170" fill="#E2E8F0"/>
      <!-- Center airbag hub -->
      <circle cx="200" cy="152" r="22" fill="#E2E8F0"/>
      <circle cx="200" cy="152" r="9" fill="#CBD5E1" stroke="#94A3B8" stroke-width="2.5"/>
    </g>
  `,

  'door-lock': `
    <!-- Exterior car door handle and lock cylinder -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <!-- Mounting recess plate -->
      <rect x="114" y="118" width="172" height="64" rx="22" fill="#E2E8F0"/>
      <!-- Pull handle bar -->
      <rect x="128" y="134" width="108" height="32" rx="12" fill="#F1F5F9"/>
      <!-- Keyhole cylinder cap -->
      <rect x="242" y="134" width="30" height="32" rx="10" fill="#CBD5E1"/>
      <circle cx="257" cy="147" r="4" fill="#64748B" stroke="none"/>
      <line x1="257" y1="150" x2="257" y2="157" stroke="#64748B" stroke-width="3"/>
    </g>
  `,

  'fuel-system': `
    <!-- Precision automotive fuel injector nozzle -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" transform="rotate(20 200 150)">
      <!-- Top O-ring & fuel inlet -->
      <rect x="190" y="72" width="20" height="16" rx="4" fill="#CBD5E1"/>
      <!-- Side electrical socket -->
      <path d="M210 92 L234 92 L234 114 L214 114" fill="#CBD5E1"/>
      <!-- Injector coil body -->
      <rect x="180" y="88" width="40" height="62" rx="8" fill="#E2E8F0"/>
      <!-- Lower nozzle shaft -->
      <rect x="188" y="150" width="24" height="40" rx="4" fill="#CBD5E1"/>
      <rect x="194" y="190" width="12" height="14" rx="2" fill="#94A3B8"/>
      <!-- Spray mist lines -->
      <line x1="194" y1="212" x2="184" y2="226" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="200" y1="214" x2="200" y2="228" stroke="#94A3B8" stroke-width="2.5"/>
      <line x1="206" y1="212" x2="216" y2="226" stroke="#94A3B8" stroke-width="2.5"/>
    </g>
  `,

  'generic-part': `
    <!-- Minimal mechanical gear emblem fallback -->
    <g fill="none" stroke="#64748B" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
      <path d="M188 86 L212 86 L216 102 C222 104 227 107 232 111 L248 104 L260 124 L248 136 C250 141 251 146 251 150 C251 154 250 159 248 164 L260 176 L248 196 L232 189 C227 193 222 196 216 198 L212 214 L188 214 L184 198 C178 196 173 193 168 189 L152 196 L140 176 L152 164 C150 159 149 154 149 150 C149 146 150 141 152 136 L140 124 L152 104 L168 111 C173 107 178 104 184 102 Z" fill="#E2E8F0"/>
      <circle cx="200" cy="150" r="24" fill="#F4F5F7"/>
      <circle cx="200" cy="150" r="10" fill="#CBD5E1"/>
    </g>
  `
});

export const PART_PLACEHOLDER_SLUGS = Object.freeze(Object.keys(PART_SVG_ARTWORK));

export function isValidPartPlaceholderSlug(slug) {
  return typeof slug === 'string' && Object.prototype.hasOwnProperty.call(PART_SVG_ARTWORK, slug);
}

export function renderPartPlaceholderSvg(slug) {
  const safeSlug = isValidPartPlaceholderSlug(slug) ? slug : 'generic-part';
  const artwork = PART_SVG_ARTWORK[safeSlug];

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="400" height="300" role="img" aria-label="${safeSlug}">
  <rect width="400" height="300" fill="#F3F4F6"/>
  <circle cx="200" cy="150" r="96" fill="#E5E7EB" fill-opacity="0.55"/>
  ${artwork}
</svg>
`;
}
