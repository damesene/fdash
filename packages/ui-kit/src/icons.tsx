import {
  ArrowDown,
  ArrowDownAZ,
  ArrowLeftRight,
  ArrowUp,
  Bookmark,
  Check,
  ChevronDown,
  ClipboardPaste,
  Copy,
  Download,
  EllipsisVertical,
  Eye,
  FolderPlus,
  GripVertical,
  House,
  Info,
  ListChecks,
  ListTodo,
  type LucideIcon,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Scissors,
  Settings,
  SquarePen,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";

/**
 * The icons of controls, by meaning. Apps name an icon; ui-kit decides how it looks, so the icon
 * set can change in one place.
 */
const ICONS = {
  copy: Copy,
  cut: Scissors,
  paste: ClipboardPaste,
  delete: Trash2,
  rename: SquarePen,
  info: Info,
  more: EllipsisVertical,
  done: Check,
  newFolder: FolderPlus,
  refresh: RefreshCw,
  sort: ArrowDownAZ,
  view: Eye,
  selectAll: ListChecks,
  home: House,
  edit: Pencil,
  add: Plus,
  expand: ChevronDown,
  upload: Upload,
  jobs: ListTodo,
  bookmarks: Bookmark,
  settings: Settings,
  star: Star,
  pin: Pin,
  remove: X,
  download: Download,
  invert: ArrowLeftRight,
  moveUp: ArrowUp,
  moveDown: ArrowDown,
  grip: GripVertical,
} as const satisfies Readonly<Record<string, LucideIcon>>;

export type IconName = keyof typeof ICONS;

/** An icon by name, sized by the control around it (hidden from assistive technology). */
export function Icon({ name, className }: { readonly name: IconName; readonly className?: string }) {
  const Svg = ICONS[name];
  return <Svg aria-hidden="true" className={className} />;
}
