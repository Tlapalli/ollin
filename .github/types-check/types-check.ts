// Published types, as a strict consumer sees them (skipLibCheck off): every entry point, and no internal members.
import { createGame, type Font, type Query } from '@tlapalli/ollin'
import { rapier } from '@tlapalli/ollin/rapier'
import { ollin } from '@tlapalli/ollin/vite'

declare const query: Query
// @ts-expect-error Query.insert is internal and stripped from the published types
query.insert(0)
declare const font: Font
// @ts-expect-error Font.glyphs is internal and stripped from the published types
void font.glyphs
void [createGame, rapier, ollin]
