---
name: High-Energy Athletic Minimalist
colors:
  surface: '#f9f9f9'
  surface-dim: '#dadada'
  surface-bright: '#f9f9f9'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f3f3f3'
  surface-container: '#eeeeee'
  surface-container-high: '#e8e8e8'
  surface-container-highest: '#e2e2e2'
  on-surface: '#1b1b1b'
  on-surface-variant: '#4c4546'
  inverse-surface: '#303030'
  inverse-on-surface: '#f1f1f1'
  outline: '#7e7576'
  outline-variant: '#cfc4c5'
  surface-tint: '#5e5e5e'
  primary: '#000000'
  on-primary: '#ffffff'
  primary-container: '#1b1b1b'
  on-primary-container: '#848484'
  inverse-primary: '#c6c6c6'
  secondary: '#5d5f5f'
  on-secondary: '#ffffff'
  secondary-container: '#dfe0e0'
  on-secondary-container: '#616363'
  tertiary: '#000000'
  on-tertiary: '#ffffff'
  tertiary-container: '#1b1b1b'
  on-tertiary-container: '#848484'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#e2e2e2'
  primary-fixed-dim: '#c6c6c6'
  on-primary-fixed: '#1b1b1b'
  on-primary-fixed-variant: '#474747'
  secondary-fixed: '#e2e2e2'
  secondary-fixed-dim: '#c6c6c7'
  on-secondary-fixed: '#1a1c1c'
  on-secondary-fixed-variant: '#454747'
  tertiary-fixed: '#e2e2e2'
  tertiary-fixed-dim: '#c6c6c6'
  on-tertiary-fixed: '#1b1b1b'
  on-tertiary-fixed-variant: '#474747'
  background: '#f9f9f9'
  on-background: '#1b1b1b'
  surface-variant: '#e2e2e2'
  surface-dark: '#0A0A0A'
  surface-light: '#F4F4F4'
  border-sharp: '#E0E0E0'
typography:
  headline-xl:
    fontFamily: Space Grotesk
    fontSize: 56px
    fontWeight: '700'
    lineHeight: 60px
    letterSpacing: -0.03em
  headline-xl-mobile:
    fontFamily: Space Grotesk
    fontSize: 36px
    fontWeight: '700'
    lineHeight: 40px
    letterSpacing: -0.02em
  headline-lg:
    fontFamily: Space Grotesk
    fontSize: 40px
    fontWeight: '700'
    lineHeight: 44px
    letterSpacing: -0.02em
  headline-lg-mobile:
    fontFamily: Space Grotesk
    fontSize: 28px
    fontWeight: '700'
    lineHeight: 32px
    letterSpacing: -0.01em
  headline-md:
    fontFamily: Space Grotesk
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 28px
  headline-sm:
    fontFamily: Space Grotesk
    fontSize: 18px
    fontWeight: '600'
    lineHeight: 24px
  body-lg:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  body-sm:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 16px
  label-md:
    fontFamily: Space Grotesk
    fontSize: 12px
    fontWeight: '700'
    lineHeight: 16px
    letterSpacing: 0.05em
spacing:
  gutter: 1.5rem
  margin: 2rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 2rem
  space-xl: 4rem
---

## Brand & Style

This design system channels an uncompromising, high-energy retail aesthetic rooted in stark black and white contrast. The design style relies on sharp lines, unapologetic minimalism, and structural precision, driving a high-octane visual rhythm optimized for modern athletic performance and street culture.

## Colors

The palette is anchored by absolute black and crisp white, creating maximum visual impact and structural clarity. High-contrast monochrome acts as the primary driver, while subtle near-black and clinical light gray surfaces provide necessary spatial separation without diluting the stark athletic tone.

## Typography

Typography is treated as a core graphic element. Headlines utilize a geometric, technical sans-serif with tight tracking and heavy weights to convey momentum and modern authority. Body text prioritizes absolute legibility, utilizing a neutral, functional grotesque that steps back to let the layout and imagery dominate.

## Layout & Spacing

A fluid grid system combined with rigid margins establishes an intentional, publication-style rhythm. The layout uses generous outer canvases juxtaposed with dense, structured internal data groupings. 

- **Desktop:** 12-column fluid grid with 24px gutters and 40px outer margins.
- **Tablet:** 8-column grid with 16px gutters and 24px outer margins.
- **Mobile:** 4-column grid with 12px gutters and 16px outer margins, collapsing large typography scales automatically.

## Elevation & Depth

Depth is conveyed strictly through high-contrast borders and stark tonal shifts rather than soft, diffused shadows. Using a flat design language with crisp, hard-edged outlines (`1px solid #000000`), the interface mimics high-end print catalogues and performance gear labeling. Layering is achieved by shifting background values between absolute white, clinical gray, and solid black.

## Shapes

The shape language is strictly sharp and uncompromising. All containers, buttons, inputs, and image cards feature `0px` border-radius (sharp corners), reinforcing the industrial, performance-driven precision of the brand.

## Components

### Buttons
Primary buttons are solid black with white bold uppercase typography, sharp 0px corners, and zero radius. Hover states invert the fill to solid white with a thick black border and black text. Secondary buttons feature a stark outline style.

### Input Fields
Inputs use a stark 1px solid black border against white or light gray fills. Focus states transition to a 2px solid black stroke with no outer glow. Labels sit strictly outside the input box in uppercase technical tracking.

### Cards
Product and content cards utilize flush imagery with zero rounded corners, bordered by crisp 1px strokes. Typography and pricing information anchor cleanly below the asset with heavy font-weight contrast.

### Checkboxes & Radios
Checkboxes and radio indicators eschew traditional rounded forms for absolute squares and hard-edged diamonds, activating via solid black fill blocks.

### Chips & Tags
Tags are rendered as dense, uppercase micro-labels encased in stark rectangular outlines or high-contrast solid black blocks.