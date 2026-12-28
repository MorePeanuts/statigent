"""论文插图的尺寸、字体和矢量输出设置。"""

from pathlib import Path

import matplotlib as mpl

mpl.use("Agg")
import matplotlib.pyplot as plt
from data import HERE
from matplotlib import font_manager
from matplotlib.lines import Line2D
from matplotlib.ticker import FuncFormatter

INK = "#132D45"
MUTED = "#52677A"
GRID = "#DCE4EB"
BASE = "#64748B"
DUAL = "#245CC5"
NOTE = "#007B72"
ORANGE = "#BC5019"

# 通栏宽度，字号与线宽以磅为单位。优先用本机宋体，无需依赖系统字体缓存。
WIDTH_MM = 160
BOLD = {"fontfamily": "STIXGeneral", "weight": "bold"}
font = Path.home() / ".local/share/fonts/NotoSerifCJKsc-Regular.otf"
if not font.exists():
    font = HERE / "fonts/NotoSerifSC-Subset.otf"
font_manager.fontManager.addfont(font)
chinese = font_manager.FontProperties(fname=font).get_name()
mpl.rcParams.update(
    {
        "font.family": ["STIXGeneral", chinese],
        "font.size": 9,
        "text.color": INK,
        "axes.labelcolor": INK,
        "axes.titlecolor": INK,
        "axes.titleweight": "bold",
        "axes.titlesize": 10,
        "axes.spines.top": False,
        "axes.spines.right": False,
        "axes.spines.left": False,
        "axes.spines.bottom": False,
        "xtick.color": MUTED,
        "ytick.color": MUTED,
        "xtick.labelsize": 8.5,
        "ytick.labelsize": 8.5,
        "xtick.major.size": 0,
        "ytick.major.size": 0,
        "xtick.major.pad": 4,
        "ytick.major.pad": 4,
        "axes.axisbelow": True,
        "grid.color": GRID,
        "grid.linewidth": 0.5,
        "svg.fonttype": "path",
        "svg.hashsalt": "statigent",
        "legend.frameon": False,
        "figure.facecolor": "white",
    }
)


def figure(height_mm):
    return plt.figure(figsize=(WIDTH_MM / 25.4, height_mm / 25.4))


def panel(fig, bounds, benchmark=None, grid="x"):
    ax = fig.add_axes(bounds)
    if benchmark:
        ax.set_title(benchmark, pad=8, fontfamily="STIXGeneral")
    ax.grid(axis=grid)
    return ax


def legend(fig, items):
    handles = [
        Line2D(
            [],
            [],
            color=color,
            label=label,
            marker=marker,
            markersize=5.5,
            linestyle=line,
            linewidth=1.4,
        )
        for label, color, marker, line in items
    ]
    fig.legend(
        handles=handles,
        loc="lower center",
        bbox_to_anchor=(0.5, 0.005),
        ncol=len(handles),
        handletextpad=0.35,
        columnspacing=1.6,
    )


@FuncFormatter
def tokens(x, _):
    if x >= 1e6:
        return f"{x / 1e6:g}M"
    if x >= 1e3:
        return f"{x / 1e3:g}K"
    return f"{x:g}"


def save(fig, name, svg):
    directory = HERE / "figures"
    directory.mkdir(exist_ok=True)
    fig.savefig(directory / f"{name}.png", dpi=600)
    if svg:
        fig.savefig(directory / f"{name}.svg", metadata={"Date": None})
    plt.close(fig)
