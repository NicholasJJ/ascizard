"""Write the game's file from art/escape.blend, after changing it by hand.

    npm run art:export
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from kit import export  # noqa

export(os.path.join(os.path.dirname(HERE), 'src/level/escape.art.json'))
