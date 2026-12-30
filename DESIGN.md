---
name: FRAMES
description: Visual identity and interface tokens for the FRAMES project board.
colors:
  brand-ink: "#0A0A0A"
  brand-paper: "#FFFFFF"
  brand-mint: "#88F4B3"
  brand-lilac: "#A491F7"
  canvas-light: "#F5F6F3"
  canvas-dark: "#17181C"
  surface-light: "#FFFFFF"
  surface-dark: "#22242B"
  ink-light: "#16171A"
  ink-dark: "#F4F3F7"
  muted-light: "#50545F"
  muted-dark: "#B9BCC8"
  divider-light: "#DADDD7"
  divider-dark: "#3B3E48"
  boundary-light: "#70776E"
  boundary-dark: "#7E8492"
  grid-light: "#CCD1C9"
  grid-dark: "#383C45"
  toolbar-light: "#FFFFFF"
  toolbar-dark: "#262830"
  on-toolbar-light: "#16171A"
  on-toolbar-dark: "#F4F3F7"
  action-hover-light: "#72E8A1"
  action-hover-dark: "#A4F8C5"
  action-active-light: "#5EDB8F"
  action-active-dark: "#72E8A1"
  focus-light: "#5233AA"
  focus-dark: "#C4B5FF"
  note-mint-light: "#D9F8E5"
  note-mint-dark: "#253D32"
  note-lilac-light: "#EBE4FF"
  note-lilac-dark: "#352C50"
  note-amber-light: "#FFF0C4"
  note-amber-dark: "#41351E"
  success-light: "#14633B"
  success-dark: "#88F4B3"
  success-surface-light: "#E6F7ED"
  success-surface-dark: "#233A30"
  warning-light: "#744C00"
  warning-dark: "#FFD27C"
  warning-surface-light: "#FFF1D5"
  warning-surface-dark: "#3D321F"
  danger-light: "#9D2738"
  danger-dark: "#FFAFBA"
  danger-surface-light: "#FCECEF"
  danger-surface-dark: "#41262E"
  on-danger-light: "#FFFFFF"
  on-danger-dark: "#2A0D13"
typography:
  display:
    fontFamily: "Archivo Black, Segoe UI, sans-serif"
    fontSize: "48px"
    fontWeight: 400
    lineHeight: "52px"
  section:
    fontFamily: "Segoe UI, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 700
    lineHeight: "26px"
  interface:
    fontFamily: "Segoe UI, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: "20px"
  mono:
    fontFamily: "Consolas, ui-monospace, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: "18px"
  emoji:
    fontFamily: "Segoe UI Emoji, Apple Color Emoji, Noto Color Emoji, sans-serif"
    fontSize: "24px"
    fontWeight: 400
    lineHeight: "1"
rounded:
  note: "2px"
  section: "4px"
  control: "6px"
  toolbar: "12px"
  board-dock: "14px"
  tool-options: "24px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  2xl: "32px"
  3xl: "48px"
components:
  button-primary:
    backgroundColor: "{colors.brand-mint}"
    textColor: "{colors.brand-ink}"
    rounded: "{rounded.control}"
---

# FRAMES design

## Overview

The approved identity uses the Overlapping Sections logo. Two straight black frames offset diagonally echo sections on the board. Mint and lilac accents bring the color of board objects into the mark.

Read this guide when designing FRAMES UI or branded assets. For UI work, Use [theme.css](src/client/theme.css) for interface colors and [object defaults](src/domain/object-defaults.ts) for stored paints on new objects. Apply the tokens within the requested scope. Preserve board behavior, saved object colors, and unrelated surfaces.

## Colors

- Use `canvas`, `surface`, `ink`, and `muted` from the active theme. Use `divider` for quiet separators, `boundary` for meaningful outlines and connectors, and `grid` for the board grid.
- Use brand mint with brand ink for the primary action. Invert the toolbar surface and icon colors for the active board tool. Give a mint button a dark outline on a light surface. Use the themed `action-hover` and `action-active` fills for pointer and press feedback.
- Use themed `focus` for keyboard focus and board selection. Use the active theme's `focus` for focus on the toolbar.
- Use the themed note fills with the theme's `ink`. Use `success`, `warning`, and `danger` as status text and icon colors over their paired status surfaces. In the top bar, show a status label only when there is a problem: **Not saved** for a save error or **Disconnected** when the connection is lost. Keep successful saves and in-progress saves silent; do not show **Saved** or **Unsaved** labels.

## Typography

Use Archivo Black for brand headings. Use Segoe UI for section titles, controls, and board copy. Use Consolas for paths and technical values. Draw stickers and the emoji picker with the platform's color emoji font, never as text. The horizontal logo uses its original lettering. The compact app mark uses the same frame geometry with a transparent background and theme-aware outlines.

## Layout

Use the spacing scale for new layouts and a quiet grid at 20 px intervals on the board. Keep the canvas visually dominant, with tools grouped by action. Size toolbar targets at 44 px where space allows. The top bar floats over the canvas as two separate islands: board identity on the left and collaboration and account controls on the right. Keep the canvas visible and interactive between them; do not join them with a full-width header surface. In a narrow window, compact the islands by hiding the board title, wordmark text, and Share text while retaining the icons and accessible control names.

## Elevation & Depth

Separate board objects and controls with solid fills and borders. Use themed surface fills, subtle borders, and the dock shadow for the top-bar islands. Use white tool and edit bars with dark icons in Light mode and dark bars with light icons in Dark mode.

## Shapes

Use the radius tokens for notes, sections, controls, and the toolbar. Show selected objects with a 2 px focus outline and square resize handles. Give keyboard focus a 3 px offset where space allows.

For brand graphics, use the [horizontal logo](docs/brand/frames-logo.png) on white at widths of 160 px or more. Leave clear space equal to at least one quarter of the symbol height. Use straight, diagonally offset frames as the supporting motif. Reserve brush texture for the logo and brand graphics.

## Components

- **Board.** Use the themed canvas, a subtle grid, labeled sections, and flat note fills. Keep connectors legible where they cross section and canvas surfaces.
- **Top bar.** Keep the brand mark and board title in the left island. Group presence, problem status, Share, Notifications, Preferences, and the participant icon in the right island. Offer Retry for a connected save error when there is no conflict. Keep status text readable when shown.
- **Toolbar.** Use one rounded dock with consistent icon strokes. Use subtle vertical rules to group Select and Hand and separate Discussion on wide screens. In a narrow window, wrap the dock into two rows and hide the rules. Use the active tool treatment for open pickers. Center a rounded pill above the dock for contextual options. Match the edit bar and options to the toolbar surface.
- **Phone.** A touch screen up to 600 px wide or 500 px high gets its own layout (`src/client/phone*`): two pills at the top, for the board's places and for people, and one bar at the bottom. The bar holds what can be done now: with the board, the selected object, the typed text, or the pen. Give each tool in it an icon and a word, except the plus, the check, and the pen's own tools, and open its choices inside the bar, never in a second one. Keep every target at least 44 px and typed text at least 16 px. A finger moves the board; it moves an object only once a tap has selected it. A finger held on an object opens the object menu there, whatever part of the object it lands on except a running page, which keeps its touches; the menu is the desktop's, sized for a finger. Open the board on something readable, not on all of it. Show a discussion as a page of its own.
- **Controls.** Keep default, hover, pressed, and keyboard-focus states visible. Use 120–160 ms transitions for feedback and honor `prefers-reduced-motion`.

## Do's and Don'ts

- Give controls concise action labels and use layout and grouping to explain the screen.
- Verify changed UI in light and dark themes, including keyboard focus, selection, and status text. Check at least 4.5:1 for normal text and 3:1 for essential non-text indicators against adjacent colors. [WCAG text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) · [WCAG non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)
