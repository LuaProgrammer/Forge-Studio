SurfacePaint Library
====================

Presets\          Assets that ship with SurfacePaint. Read-only: the app never writes here,
                  so updates can replace this folder safely. To change a preset, use it and
                  save your own copy (it goes to Custom Imports).

Custom Imports\   Your own assets. Everything you save from the app lands here, and you can
                  drop files into its folders, then press refresh in the Assets panel.

Both have the same folders:
  Materials        your PBR texture sets (Poly Haven, ambientCG, cgbookcase…). PNG or JPG. Zips are unpacked for you.
                   (None ship with the app: the preset smart materials use procedural materials.)
  Smart Materials  layer stacks (*.smart.json)
  Smart Masks      saved masks (*.smart-mask.json)
  Alphas           grayscale brush shapes (white paints)
  Decals           transparent PNGs
  HDRIs            .hdr / .exr skies for lighting
  Brushes          brush presets
  Export Presets   export map layouts
  Generators       generator presets (*.generator.json): which generator, with which settings
  Filters          filter presets (*.filter.json) for masks and layer effects
