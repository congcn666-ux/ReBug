param([int]$OwnerId,[string]$Destination)
$ErrorActionPreference='Stop'
$isolated = $env:REBUG_QA_DESKTOP -match '^ReBugQA-[a-f0-9]{32}$'
$ciDesktop = $env:GITHUB_ACTIONS -eq 'true' -and $env:RUNNER_ENVIRONMENT -eq 'github-hosted' -and $env:REBUG_QA_DESKTOP -match '^gha:.+$'
if (-not ($isolated -or $ciDesktop)) { throw 'Isolated desktop required' }
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class SaveDialog {
    delegate bool Callback(IntPtr h,IntPtr extra);
    [DllImport("user32.dll")] static extern bool EnumWindows(Callback cb,IntPtr extra);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent,Callback cb,IntPtr extra);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out int pid);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder text,int len);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h,int msg,IntPtr w,StringBuilder text);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
    [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h,int id);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
    static string Kind(IntPtr h) {
        var b=new StringBuilder(128);
        GetClassName(h,b,b.Capacity);
        return b.ToString();
    }
    public static bool Save(int owner,string dest){
        bool saved=false;
        EnumWindows((dialog,unused)=>{
            int pid;
            GetWindowThreadProcessId(dialog,out pid);
            if(pid!=owner || Kind(dialog)!="#32770")return true;
            IntPtr ok=GetDlgItem(dialog,1);
            if(ok==IntPtr.Zero)return true;
            EnumChildWindows(dialog,(edit,arg)=>{
                if(Kind(edit)!="Edit")return true;
                var value=new StringBuilder(512);
                SendMessage(edit,13,(IntPtr)value.Capacity,value);
                var current=value.ToString();
                if(!current.EndsWith(".spec.ts") && !current.EndsWith(".spec"))return true;
                // The shell appends the hidden extension when saving. Replace
                // the selection as a user edit so the shell sees the change.
                var input=current.EndsWith(".spec") && dest.EndsWith(".spec.ts")
                    ? dest.Substring(0,dest.Length-3) : dest;
                Console.WriteLine("Native dialog hides extension: "+current.EndsWith(".spec"));
                SendMessage(edit,0xB1,IntPtr.Zero,new IntPtr(-1));
                SendMessage(edit,0xC2,IntPtr.Zero,new StringBuilder(input));
                SendMessage(edit,13,(IntPtr)value.Capacity,value);
                if(value.ToString()==input)saved=PostMessage(ok,0xF5,IntPtr.Zero,IntPtr.Zero);
                return !saved;
            },IntPtr.Zero);
            return !saved;
        },IntPtr.Zero);
        return saved;
    }
}
'@
for($i=0;$i -lt 50;$i++){
    if ([SaveDialog]::Save($OwnerId,$Destination)) { exit 0 }
    Start-Sleep -Milliseconds 150
}
throw "Native save dialog not found for test host $OwnerId"
