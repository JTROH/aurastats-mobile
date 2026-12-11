"""
Generate reference values for AuraStats from SciPy / statsmodels / pingouin.
Run:  python tests/reference/generate_reference.py   (writes tests/reference/reference.json)
Requires: scipy>=1.11, statsmodels, pingouin, numpy, pandas
"""
import json, os, itertools
import numpy as np, pandas as pd
from scipy import stats, optimize
import statsmodels.api as sm
import statsmodels.formula.api as smf
from statsmodels.stats.oneway import anova_oneway
from statsmodels.stats.weightstats import ttost_ind, ttost_paired
import pingouin as pg

OUT = {}
def put(key, inputs, expected):
    OUT[key] = {"inputs": inputs, "expected": expected}

def f(x):
    """json-safe float"""
    x = float(x)
    return None if not np.isfinite(x) else x

# ---------- two-group tests ----------
A=[10.1,10.3,9.9,10.2]; B=[10.4,12.9,8.1,11.8,9.0,13.5,7.6]; C=[11.0,11.2,10.9]
for name,(x,y) in {"ab":(A,B),"ac":(A,C),"g12":([2.0,4,4,5,4,5,7,8],[1.0,2,2,4,3,2,5,4])}.items():
    w=stats.ttest_ind(x,y,equal_var=False); s=stats.ttest_ind(x,y)
    put(f"welch_{name}",{"x":x,"y":y},{"t":f(w.statistic),"p":f(w.pvalue),"df":f(w.df),
        "ci":[f(v) for v in w.confidence_interval()],"student_p":f(s.pvalue),"student_ci":[f(v) for v in s.confidence_interval()]})

# Mann-Whitney exact (no ties) and asymptotic (ties)
mw_cases={"3v3":([1.1,2.3,3.2],[4.5,5.1,6.7]),"5v5":([1.1,2.3,3.2,3.9,4.4],[4.5,5.1,6.7,7.0,8.2]),
          "4v7":([3.1,5.2,1.4,8.8],[2.2,9.1,7.7,6.3,4.4,10.5,12.0]),"ties":([2.0,4,4,5,4,5,7,8],[1.0,2,2,4,3,2,5,4]),
          "12v11":(list(np.round(np.random.default_rng(3).normal(10,2,12),3)),list(np.round(np.random.default_rng(4).normal(11,2,11),3)))}
for k,(x,y) in mw_cases.items():
    ties=len(set(x+y))<len(x+y)
    r=stats.mannwhitneyu(x,y,method="asymptotic" if ties else "exact")
    put(f"mw_{k}",{"x":x,"y":y},{"U":f(r.statistic),"p":f(r.pvalue),"method":"asymptotic" if ties else "exact"})

wx_cases={"n5":([10.2,11.5,9.8,12.1,10.9],[11.0,12.9,10.5,13.4,12.3]),
          "n6":([10.2,11.5,9.8,12.1,10.9,11.1],[11.0,12.9,10.5,13.4,12.3,12.0]),
          "n9mixed":([5.1,6.2,4.8,7.7,6.0,5.5,6.9,7.1,5.0],[5.6,6.0,5.9,7.0,6.8,6.1,7.4,6.6,5.3]),
          "ties":([2.0,4,4,5,4,5,7,8],[1.0,2,2,4,3,2,5,4])}
for k,(x,y) in wx_cases.items():
    d=np.array(x)-np.array(y); ties=len(set(np.abs(d)))<len(d)
    r=stats.wilcoxon(x,y,method="approx" if ties else "exact",correction=True)
    put(f"wx_{k}",{"x":x,"y":y},{"W":f(r.statistic),"p":f(r.pvalue)})

# Paired t
x=[10.2,11.5,9.8,12.1,10.9,11.1]; y=[11.0,12.9,10.5,13.4,12.3,12.0]
r=stats.ttest_rel(x,y); put("paired",{"x":x,"y":y},{"t":f(r.statistic),"p":f(r.pvalue),"ci":[f(v) for v in r.confidence_interval()]})

# TOST
x=[98.2,101.5,99.7,100.9,97.8,100.2]; y=[99.1,100.4,98.8,101.7,99.9,100.6,98.5]
p,lo,up=ttost_ind(np.array(x),np.array(y),-2.0,2.0,usevar="unequal")
put("tost_ind",{"x":x,"y":y,"margin":2.0},{"p":f(p),"pLower":f(lo[1]),"pUpper":f(up[1])})
xp=[98.2,101.5,99.7,100.9,97.8,100.2]; yp=[98.9,101.1,100.5,101.2,98.6,100.0]
p,lo,up=ttost_paired(np.array(xp),np.array(yp),-1.0,1.0)
put("tost_paired",{"x":xp,"y":yp,"margin":1.0},{"p":f(p),"pLower":f(lo[1]),"pUpper":f(up[1])})

# ---------- k-group ----------
groups={"A":A,"B":B,"C":C}
res=anova_oneway([A,B,C],use_var="unequal")
df=pd.DataFrame({"v":A+B+C,"g":["A"]*4+["B"]*7+["C"]*3})
gh=pg.pairwise_gameshowell(df,dv="v",between="g")
put("welch_anova_hetero",{"groups":[A,B,C],"names":["A","B","C"]},
    {"F":f(res.statistic),"p":f(res.pvalue),"df2":f(res.df_denom),
     "gh":[{"a":r.A,"b":r.B,"diff":f(r["diff"]),"p":f(r.pval)} for _,r in gh.iterrows()]})
tk=stats.tukey_hsd(A,B,C); ci=tk.confidence_interval()
put("tukey_hetero",{"groups":[A,B,C]},{"p":[[f(v) for v in row] for row in tk.pvalue],
    "ci_low":[[f(v) for v in row] for row in ci.low],"ci_high":[[f(v) for v in row] for row in ci.high],
    "F":f(stats.f_oneway(A,B,C).statistic),"pF":f(stats.f_oneway(A,B,C).pvalue)})

ctrl=[1.02,0.94,1.11,0.98,1.05]; c2=[1.85,2.12,1.96,2.04,1.78]; c3=[3.42,3.15,3.68,3.29,3.51]; c4=[1.10,1.25,0.97,1.18]
dn=stats.dunnett(c2,c3,c4,control=ctrl,random_state=1); dci=dn.confidence_interval()
put("dunnett",{"groups":[ctrl,c2,c3,c4]},{"p":[f(v) for v in dn.pvalue],"ci_low":[f(v) for v in dci.low],"ci_high":[f(v) for v in dci.high]})

kw=stats.kruskal(A,B,C); put("kruskal",{"groups":[A,B,C]},{"H":f(kw.statistic),"p":f(kw.pvalue)})

# Repeated measures (blocks x treatments)
M=np.array([[5.1,6.0,7.2],[4.8,5.9,6.1],[6.2,6.6,8.4],[5.5,6.9,7.0],[4.9,5.2,6.6],[5.8,7.1,7.9]])
long=pd.DataFrame([(i,j,M[i,j]) for i in range(M.shape[0]) for j in range(M.shape[1])],columns=["s","t","v"])
rm=pg.rm_anova(long,dv="v",within="t",subject="s",correction=True,detailed=True)
row=rm.iloc[0]
fr=stats.friedmanchisquare(*M.T)
put("rm_anova",{"matrix":M.tolist()},{"F":f(row.F),"p":f(row["p_unc"]),"pGG":f(row["p_GG_corr"]),"eps":f(row["eps"]),
    "friedman":f(fr.statistic),"friedman_p":f(fr.pvalue)})

# Generalized ESD reference (independent implementation)
def esd(x,r,alpha=0.05):
    x=list(x); n=len(x); res=[]
    work=list(x)
    for i in range(1,r+1):
        m=np.mean(work); s=np.std(work,ddof=1); j=int(np.argmax(np.abs(np.array(work)-m))); R=abs(work[j]-m)/s
        nn=n-i+1; t=stats.t.ppf(1-alpha/(2*nn),nn-2); lam=(nn-1)*t/np.sqrt((nn-2+t*t)*nn)
        res.append((work[j],R,lam)); work.pop(j)
    last=max([i+1 for i,(v,R,l) in enumerate(res) if R>l],default=0)
    return [v for v,_,_ in res[:last]]
xs=[10,10.1,9.9,10.2,9.8,10.05,25,25.5]
put("esd_masking",{"x":xs},{"outliers":esd(xs,2)})

# Residual Shapiro (pooled)
resid=np.concatenate([np.array(g)-np.mean(g) for g in (A,B,C)])
put("resid_shapiro",{"groups":[A,B,C]},{"W":f(stats.shapiro(resid).statistic),"p":f(stats.shapiro(resid).pvalue)})

json.dump(OUT, open(os.path.join(os.path.dirname(__file__),"reference.json"),"w"), indent=1)
print("wrote", len(OUT), "cases")
