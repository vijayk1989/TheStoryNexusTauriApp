import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { BookOpen, Maximize, Minimize, User, StickyNote, MoreVertical, FileText, Settings, HelpCircle, ScrollText, Book, Settings2, Clock, MessageSquarePlus, Bot, ImageIcon, Wrench, Palette, Pencil, Loader2, Regex } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MainLexicalEditor } from "@/components/editor/mainLexicalEditor";
import { ChapterOutline } from "./ChapterOutline";
import { ChapterPOVEditor } from "@/features/chapters/components/ChapterPOVEditor";
import { useStoryContext } from "@/features/stories/context/StoryContext";
import { DownloadMenu } from "@/components/ui/DownloadMenu";
import { ChapterNotesEditor } from "@/features/chapters/components/ChapterNotesEditor";
import { DraftsPanel } from "@/features/drafts/components/DraftsPanel";
import { AISettingsPanel } from "@/features/ai/components/AISettingsPanel";
import { PromptsPanel } from "@/features/prompts/components/PromptsPanel";
import { PromptsManager } from "@/features/prompts/components/PromptsManager";
import { PromptDefaultsPanel } from "@/features/prompts/components/PromptDefaultsPanel";
import { SimpleWriteSettingsPanel } from "@/features/prompts/components/SimpleWriteSettingsPanel";
import { BrainstormPanel } from "@/features/brainstorm/components/BrainstormPanel";
import { useBrainstormTaskStore } from '@/features/brainstorm/stores/useBrainstormTaskStore';
import { LorebookPanel } from "@/features/lorebook/components/LorebookPanel";
import { TimelinePanel } from "@/features/timeline/components/TimelinePanel";
import { AgentsManager } from "@/features/agents/components/AgentsManager";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import BasicsGuide from "@/features/guide/components/BasicsGuide";
import LorebookGuide from "@/features/guide/components/LorebookGuide";
import PromptGuide from "@/features/guide/components/PromptGuide";
import BrainstormGuide from "@/features/guide/components/BrainstormGuide";
import AgenticGuideTabs from "@/features/guide/components/AgenticGuideTabs";
import SimpleWriteGuide from "@/features/guide/components/SimpleWriteGuide";
import TimelineGuide from "@/features/guide/components/TimelineGuide";
import {
    Sheet,
    SheetContent,
    SheetHeader,
    SheetTitle,
} from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TimelineExtractionDialog } from "@/features/chapters/components/TimelineExtractionDialog";
import { ImageGalleryPanel } from "@/features/images/components/ImageGalleryPanel";
import { MiscSettingsPanel } from "@/features/settings/components/MiscSettingsPanel";
import { ThemeSettingsPanel } from "@/features/theme/components/ThemeSettingsPanel";
import { addOpenPromptsPanelListener } from "@/features/prompts/utils/openPromptsPanel";
import { useStoryStore } from "@/features/stories/stores/useStoryStore";
import { assetReference, resolveAssetDisplayUrl } from "@/features/images/services/assetStorage";
import { ResponseRulesPanel } from '@/features/response-rules/ResponseRulesPanel';

type ToolPanelType = "chapterOutline" | "chapterPOV" | "chapterNotes" | "drafts" | "aiSettings" | "guide" | "prompts" | "lorebook" | "timeline" | "agents" | "promptDefaults" | "responseRules" | "simpleWriteSettings" | "brainstorm" | "imageGallery" | "themeSettings" | "miscSettings" | null;

interface StoryEditorProps {
    onSiteDataChanged?: (preferredStoryId?: string | null) => Promise<void> | void;
    onOpenStartupWizard?: () => void;
}

function ToolSectionLabel({ children }: { children: string }) {
    return (
        <div className="col-span-2 mt-2 first:mt-0 px-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            {children}
        </div>
    );
}

export function StoryEditor({ onSiteDataChanged, onOpenStartupWizard }: StoryEditorProps) {
    const hasBackgroundBrainstorm = useBrainstormTaskStore(state => Object.values(state.tasks).some(task => task.status === 'running'));
    const [openPanel, setOpenPanel] = useState<ToolPanelType>(null);
    const [isMaximized, setIsMaximized] = useState(false);
    const [isBrainstormExpanded, setIsBrainstormExpanded] = useState(false);
    const [isPromptsExpanded, setIsPromptsExpanded] = useState(false);
    const [isExtractDialogOpen, setIsExtractDialogOpen] = useState(false);
    const editorRootRef = useRef<HTMLDivElement | null>(null);
    const openPromptsTimeoutRef = useRef<number | undefined>(undefined);
    const { currentChapterId, currentStoryId } = useStoryContext();
    const currentStory = useStoryStore((state) => state.currentStory);
    const [editorBackgroundUrl, setEditorBackgroundUrl] = useState("");
    const isMobile = useIsMobile();

    const editorBackground = currentStory?.editorBackground;
    const hasEnabledEditorBackground = !!editorBackground?.assetId && editorBackground.enabled !== false;

    useEffect(() => {
        if (!hasEnabledEditorBackground || !editorBackground?.assetId) {
            setEditorBackgroundUrl("");
            return;
        }

        let cancelled = false;
        resolveAssetDisplayUrl(assetReference(editorBackground.assetId))
            .then((url) => {
                if (!cancelled) setEditorBackgroundUrl(url);
            })
            .catch(() => {
                if (!cancelled) setEditorBackgroundUrl("");
            });

        return () => {
            cancelled = true;
        };
    }, [editorBackground?.assetId, hasEnabledEditorBackground]);

    const editorBackgroundStyle = editorBackgroundUrl
        ? ({
            "--sn-editor-bg-image": `url("${editorBackgroundUrl.replace(/"/g, '\\"')}")`,
            "--sn-editor-bg-overlay-opacity": String(editorBackground?.dim ?? 0.62),
            "--sn-editor-bg-size": editorBackground?.fit === "contain-repeat" ? "contain" : editorBackground?.fit ?? "cover",
            "--sn-editor-bg-repeat": editorBackground?.fit === "contain-repeat" ? "repeat" : "no-repeat",
            "--sn-editor-bg-position": editorBackground?.position ?? "center",
        } as CSSProperties)
        : undefined;

    const openPromptsPanelFromCurrentPanel = useCallback(() => {
        if (!editorRootRef.current?.getClientRects().length) return;

        window.clearTimeout(openPromptsTimeoutRef.current);
        setOpenPanel(null);
        openPromptsTimeoutRef.current = window.setTimeout(() => setOpenPanel("prompts"), 100);
    }, []);

    useEffect(() => {
        const removeListener = addOpenPromptsPanelListener(openPromptsPanelFromCurrentPanel);
        return () => {
            window.clearTimeout(openPromptsTimeoutRef.current);
            removeListener();
        };
    }, [openPromptsPanelFromCurrentPanel]);

    const handleExtract = () => {
        if (!currentStoryId || !currentChapterId) return;
        setIsExtractDialogOpen(true);
    };

    const handleOpenPanel = (panel: ToolPanelType) => {
        setOpenPanel(panel === openPanel ? null : panel);
    };

    const handleOpenStartupWizard = useCallback(() => {
        setOpenPanel(null);
        window.setTimeout(() => onOpenStartupWizard?.(), 100);
    }, [onOpenStartupWizard]);

    const toggleMaximize = () => {
        setIsMaximized(!isMaximized);
    };

    const maximizeButton = (
        <Button
            variant="ghost"
            size="icon"
            onClick={toggleMaximize}
            title={isMaximized ? "Minimize Editor" : "Maximize Editor"}
            className="hidden md:inline-flex"
        >
            {isMaximized ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
        </Button>
    );

    // Sidebar content for both desktop and mobile dropdown
    const sidebarButtons = (
        <>
            <ToolSectionLabel>Chapter</ToolSectionLabel>
            <Button
                variant={openPanel === "chapterOutline" ? "default" : "outline"}
                size="sm"
                className="justify-start w-full"
                onClick={() => handleOpenPanel("chapterOutline")}
            >
                <BookOpen className="h-4 w-4 mr-2 shrink-0" />
                <span className="truncate">Outline</span>
            </Button>

            <Button
                variant={openPanel === "chapterPOV" ? "default" : "outline"}
                size="sm"
                className="justify-start w-full"
                onClick={() => handleOpenPanel("chapterPOV")}
            >
                <User className="h-4 w-4 mr-2 shrink-0" />
                <span className="truncate">Edit POV</span>
            </Button>

            <Button
                variant={openPanel === "chapterNotes" ? "default" : "outline"}
                size="sm"
                className="justify-start w-full"
                onClick={() => handleOpenPanel("chapterNotes")}
            >
                <StickyNote className="h-4 w-4 mr-2 shrink-0" />
                <span className="truncate">Chapter Notes</span>
            </Button>

            <Button
                variant={openPanel === "drafts" ? "default" : "outline"}
                size="sm"
                className="justify-start w-full"
                onClick={() => handleOpenPanel("drafts")}
            >
                <FileText className="h-4 w-4 mr-2 shrink-0" />
                <span className="truncate">Drafts</span>
            </Button>

            {currentChapterId && (
                <DownloadMenu
                    type="chapter"
                    id={currentChapterId}
                    variant="outline"
                    size="sm"
                    showIcon={true}
                    label="Download"
                    className="justify-start w-full"
                />
            )}

            <ToolSectionLabel>Story Context</ToolSectionLabel>
            <Button
                variant={openPanel === "lorebook" ? "default" : "outline"}
                size="sm"
                className="justify-start w-full"
                onClick={() => handleOpenPanel("lorebook")}
            >
                <Book className="h-4 w-4 mr-2 shrink-0" />
                <span className="truncate">Lorebook</span>
            </Button>

            <Button
                variant={openPanel === "timeline" ? "default" : "outline"}
                size="sm"
                className="justify-start w-full"
                onClick={() => handleOpenPanel("timeline")}
            >
                <Clock className="h-4 w-4 mr-2 shrink-0" />
                <span className="truncate">Timeline</span>
            </Button>

            <Button
                variant={openPanel === "imageGallery" ? "default" : "outline"}
                size="sm"
                className="justify-start w-full"
                onClick={() => handleOpenPanel("imageGallery")}
            >
                <ImageIcon className="h-4 w-4 mr-2 shrink-0" />
                <span className="truncate">Images</span>
            </Button>

            <Button
                variant="outline"
                size="sm"
                className="justify-start w-full"
                onClick={handleExtract}
                disabled={!currentChapterId}
            >
                <Clock className="h-4 w-4 mr-2 shrink-0" />
                <span className="truncate">Extract</span>
            </Button>

            <ToolSectionLabel>AI Tools</ToolSectionLabel>
            <Button
                variant={openPanel === "brainstorm" ? "default" : "outline"}
                size="sm"
                className="justify-start w-full"
                onClick={() => handleOpenPanel("brainstorm")}
            >
                <MessageSquarePlus className="h-4 w-4 mr-2 shrink-0" />
                <span className="truncate">Brainstorm</span>
                {hasBackgroundBrainstorm && <Loader2 aria-hidden="true" className="ml-auto h-3 w-3 animate-spin" />}
            </Button>

            <Button
                variant={openPanel === "simpleWriteSettings" ? "default" : "outline"}
                size="sm"
                className="justify-start w-full"
                onClick={() => handleOpenPanel("simpleWriteSettings")}
            >
                <Pencil className="h-4 w-4 mr-2 shrink-0" />
                <span className="truncate">Simple Write</span>
            </Button>

            <Button
                variant={openPanel === "prompts" ? "default" : "outline"}
                size="sm"
                className="justify-start w-full"
                onClick={() => handleOpenPanel("prompts")}
            >
                <ScrollText className="h-4 w-4 mr-2 shrink-0" />
                <span className="truncate">Prompts</span>
            </Button>

            <Button
                variant={openPanel === "promptDefaults" ? "default" : "outline"}
                size="sm"
                className="justify-start w-full"
                onClick={() => handleOpenPanel("promptDefaults")}
            >
                <Settings2 className="h-4 w-4 mr-2 shrink-0" />
                <span className="truncate">Prompt Defaults</span>
            </Button>

            <Button
                variant={openPanel === "agents" ? "default" : "outline"}
                size="sm"
                className="justify-start w-full"
                onClick={() => handleOpenPanel("agents")}
            >
                <Bot className="h-4 w-4 mr-2 shrink-0" />
                <span className="truncate">Agents</span>
            </Button>

            <Button variant={openPanel === "responseRules" ? "default" : "outline"} size="sm" className="justify-start w-full" onClick={() => handleOpenPanel("responseRules")}>
                <Regex className="h-4 w-4 mr-2 shrink-0" />
                <span className="truncate">Response Rules</span>
            </Button>

            <ToolSectionLabel>Settings</ToolSectionLabel>
            <Button
                variant={openPanel === "aiSettings" ? "default" : "outline"}
                size="sm"
                className="justify-start w-full"
                onClick={() => handleOpenPanel("aiSettings")}
            >
                <Settings className="h-4 w-4 mr-2 shrink-0" />
                <span className="truncate">AI Settings</span>
            </Button>

            <Button
                variant={openPanel === "themeSettings" ? "default" : "outline"}
                size="sm"
                className="justify-start w-full"
                onClick={() => handleOpenPanel("themeSettings")}
            >
                <Palette className="h-4 w-4 mr-2 shrink-0" />
                <span className="truncate">Theme</span>
            </Button>

            <Button
                variant={openPanel === "guide" ? "default" : "outline"}
                size="sm"
                className="justify-start w-full"
                onClick={() => handleOpenPanel("guide")}
            >
                <HelpCircle className="h-4 w-4 mr-2 shrink-0" />
                <span className="truncate">Guide</span>
            </Button>

            <Button
                variant={openPanel === "miscSettings" ? "default" : "outline"}
                size="sm"
                className="justify-start w-full"
                onClick={() => handleOpenPanel("miscSettings")}
            >
                <Wrench className="h-4 w-4 mr-2 shrink-0" />
                <span className="truncate">Backup & Delete</span>
            </Button>
        </>
    );

    return (
        <div ref={editorRootRef} className="flex min-h-screen bg-background">
            {/* Main Editor Area */}
            <div
                className={`sn-story-editor-main-area flex-1 flex justify-center min-w-0 ${isMaximized ? '' : 'px-2 md:px-6'}`}
                style={editorBackgroundStyle}
            >
                <div className={`min-w-0 ${isMaximized ? 'w-full' : 'max-w-[1200px] w-full'}`}>
                    <MainLexicalEditor maximizeButton={maximizeButton} />
                </div>
            </div>

            {/* Desktop: Right Sidebar with Tools */}
            <div className="sticky top-0 hidden h-screen w-80 flex-shrink-0 flex-col border-l border-border bg-surface md:flex">
                <div className="grid grid-cols-2 gap-2 overflow-y-auto p-3">
                    {sidebarButtons}
                </div>
            </div>

            {/* Mobile: Floating Action Button with Dropdown */}
            {isMobile && (
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button
                            variant="default"
                            size="icon"
                            className="fixed bottom-20 right-4 z-40 h-12 w-12 rounded-full shadow-lg"
                        >
                            <MoreVertical className="h-5 w-5" />
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" side="top" className="w-48">
                        <DropdownMenuLabel>Chapter</DropdownMenuLabel>
                        <DropdownMenuItem onClick={() => handleOpenPanel("chapterOutline")}>
                            <BookOpen className="h-4 w-4 mr-2" />
                            Outline
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleOpenPanel("chapterPOV")}>
                            <User className="h-4 w-4 mr-2" />
                            Edit POV
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleOpenPanel("chapterNotes")}>
                            <StickyNote className="h-4 w-4 mr-2" />
                            Chapter Notes
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleOpenPanel("drafts")}>
                            <FileText className="h-4 w-4 mr-2" />
                            Drafts
                        </DropdownMenuItem>

                        <DropdownMenuSeparator />
                        <DropdownMenuLabel>Story Context</DropdownMenuLabel>
                        <DropdownMenuItem onClick={() => handleOpenPanel("lorebook")}>
                            <Book className="h-4 w-4 mr-2" />
                            Lorebook
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleOpenPanel("timeline")}>
                            <Clock className="h-4 w-4 mr-2" />
                            Timeline
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleOpenPanel("imageGallery")}>
                            <ImageIcon className="h-4 w-4 mr-2" />
                            Images
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={handleExtract} disabled={!currentChapterId}>
                            <Clock className="h-4 w-4 mr-2" />
                            Extract
                        </DropdownMenuItem>

                        <DropdownMenuSeparator />
                        <DropdownMenuLabel>AI Tools</DropdownMenuLabel>
                        <DropdownMenuItem onClick={() => handleOpenPanel("brainstorm")}>
                            <MessageSquarePlus className="h-4 w-4 mr-2" />
                            Brainstorm
                            {hasBackgroundBrainstorm && <Loader2 aria-hidden="true" className="ml-auto h-3 w-3 animate-spin" />}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleOpenPanel("simpleWriteSettings")}>
                            <Pencil className="h-4 w-4 mr-2" />
                            Simple Write
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleOpenPanel("prompts")}>
                            <ScrollText className="h-4 w-4 mr-2" />
                            Prompts
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleOpenPanel("promptDefaults")}>
                            <Settings2 className="h-4 w-4 mr-2" />
                            Prompt Defaults
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleOpenPanel("agents")}>
                            <Bot className="h-4 w-4 mr-2" />
                            Agents
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleOpenPanel("responseRules")}>
                            <Regex className="h-4 w-4 mr-2" />
                            Response Rules
                        </DropdownMenuItem>

                        <DropdownMenuSeparator />
                        <DropdownMenuLabel>Settings</DropdownMenuLabel>
                        <DropdownMenuItem onClick={() => handleOpenPanel("aiSettings")}>
                            <Settings className="h-4 w-4 mr-2" />
                            AI Settings
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleOpenPanel("themeSettings")}>
                            <Palette className="h-4 w-4 mr-2" />
                            Theme
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleOpenPanel("guide")}>
                            <HelpCircle className="h-4 w-4 mr-2" />
                            Guide
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleOpenPanel("miscSettings")}>
                            <Wrench className="h-4 w-4 mr-2" />
                            Backup & Delete
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            )}

            {/* Chapter Outline Sheet */}
            <Sheet open={openPanel === "chapterOutline"} onOpenChange={(open) => !open && setOpenPanel(null)}>
                <SheetContent
                    side="right"
                    className="h-[100vh] w-full md:min-w-[500px] md:w-auto"
                >
                    <SheetHeader>
                        <SheetTitle>Chapter Outline</SheetTitle>
                    </SheetHeader>
                    <div className="overflow-y-auto h-[calc(100vh-80px)] px-2 pt-2">
                        <ChapterOutline />
                    </div>
                </SheetContent>
            </Sheet>

            {/* Chapter POV Sheet */}
            <Sheet open={openPanel === "chapterPOV"} onOpenChange={(open) => !open && setOpenPanel(null)}>
                <SheetContent
                    side="right"
                    className="h-[100vh] w-full md:min-w-[500px] md:w-auto"
                >
                    <SheetHeader>
                        <SheetTitle>Edit Chapter POV</SheetTitle>
                    </SheetHeader>
                    <div className="overflow-y-auto h-[calc(100vh-80px)] px-2 pt-2">
                        <ChapterPOVEditor onClose={() => setOpenPanel(null)} />
                    </div>
                </SheetContent>
            </Sheet>

            {/* Chapter Notes Sheet - responsive width */}
            <Sheet open={openPanel === "chapterNotes"} onOpenChange={(open) => !open && setOpenPanel(null)}>
                <SheetContent
                    side="right"
                    className="h-[100vh] w-full md:min-w-[800px] md:w-auto"
                >
                    <SheetHeader>
                        <SheetTitle>Scribble</SheetTitle>
                    </SheetHeader>
                    <div className="overflow-y-auto h-[100vh]">
                        <ChapterNotesEditor onClose={() => setOpenPanel(null)} />
                    </div>
                </SheetContent>
            </Sheet>

            {/* Timeline Sheet */}
            <Sheet open={openPanel === "timeline"} onOpenChange={(open) => !open && setOpenPanel(null)}>
                <SheetContent
                    side="right"
                    className="h-[100vh] w-full md:min-w-[680px] md:w-auto"
                >
                    <SheetHeader>
                        <SheetTitle>Timeline</SheetTitle>
                    </SheetHeader>
                    <div className="overflow-y-auto h-[calc(100vh-80px)] px-2 pt-2">
                        <TimelinePanel />
                    </div>
                </SheetContent>
            </Sheet>

            {/* Drafts Sheet */}
            <Sheet open={openPanel === "drafts"} onOpenChange={(open) => !open && setOpenPanel(null)}>
                <SheetContent
                    side="right"
                    className="h-[100vh] w-full md:min-w-[500px] md:w-auto"
                >
                    <SheetHeader>
                        <SheetTitle>Drafts</SheetTitle>
                    </SheetHeader>
                    <div className="overflow-y-auto h-[calc(100vh-80px)] px-2">
                        <DraftsPanel />
                    </div>
                </SheetContent>
            </Sheet>

            {/* AI Settings Sheet */}
            <Sheet open={openPanel === "aiSettings"} onOpenChange={(open) => !open && setOpenPanel(null)}>
                <SheetContent
                    side="right"
                    className="h-[100vh] w-full md:min-w-[500px] md:w-auto"
                >
                    <SheetHeader>
                        <SheetTitle>AI Settings</SheetTitle>
                    </SheetHeader>
                    <div className="overflow-y-auto h-[calc(100vh-80px)] px-2 pt-2">
                        <AISettingsPanel />
                    </div>
                </SheetContent>
            </Sheet>

            {/* Theme Settings Sheet */}
            <Sheet open={openPanel === "themeSettings"} onOpenChange={(open) => !open && setOpenPanel(null)}>
                <SheetContent
                    side="right"
                    className="h-[100vh] w-full md:min-w-[560px] md:w-auto"
                >
                    <SheetHeader>
                        <SheetTitle>Theme</SheetTitle>
                    </SheetHeader>
                    <div className="overflow-y-auto h-[calc(100vh-80px)] px-2 pt-2">
                        <ThemeSettingsPanel />
                    </div>
                </SheetContent>
            </Sheet>

            {/* Guide Sheet */}
            <Sheet open={openPanel === "guide"} onOpenChange={(open) => !open && setOpenPanel(null)}>
                <SheetContent
                    side="right"
                    className="h-[100vh] w-full md:min-w-[700px] md:w-auto"
                >
                    <SheetHeader>
                        <SheetTitle>The Story Nexus Guide</SheetTitle>
                    </SheetHeader>
                    <div className="overflow-y-auto h-[calc(100vh-80px)] px-2 pt-2">
                        <Tabs defaultValue="basics" className="w-full">
                            <div className="overflow-x-auto -mx-2 px-2">
                                <TabsList className="inline-flex w-max mb-4">
                                    <TabsTrigger value="basics" className="text-xs">Basics</TabsTrigger>
                                    <TabsTrigger value="simple-write" className="text-xs">Simple Write</TabsTrigger>
                                    <TabsTrigger value="lorebook" className="text-xs">Lorebook</TabsTrigger>
                                    <TabsTrigger value="timeline" className="text-xs">Timeline</TabsTrigger>
                                    <TabsTrigger value="prompts" className="text-xs">Prompts</TabsTrigger>
                                    <TabsTrigger value="agentic" className="text-xs">Agentic</TabsTrigger>
                                    <TabsTrigger value="brainstorm" className="text-xs">Brainstorm</TabsTrigger>
                                </TabsList>
                            </div>
                            <TabsContent value="basics">
                                <BasicsGuide onOpenStartupWizard={handleOpenStartupWizard} />
                            </TabsContent>
                            <TabsContent value="simple-write"><SimpleWriteGuide /></TabsContent>
                            <TabsContent value="lorebook"><LorebookGuide /></TabsContent>
                            <TabsContent value="timeline"><TimelineGuide /></TabsContent>
                            <TabsContent value="prompts"><PromptGuide /></TabsContent>
                            <TabsContent value="agentic"><AgenticGuideTabs /></TabsContent>
                            <TabsContent value="brainstorm"><BrainstormGuide /></TabsContent>
                        </Tabs>
                    </div>
                </SheetContent>
            </Sheet>

            {/* Lorebook Sheet */}
            <Sheet open={openPanel === "lorebook"} onOpenChange={(open) => !open && setOpenPanel(null)}>
                <SheetContent
                    side="right"
                    className="h-[100vh] w-full md:min-w-[600px] md:w-auto"
                >
                    <SheetHeader>
                        <SheetTitle>Lorebook</SheetTitle>
                    </SheetHeader>
                    <div className="overflow-y-auto h-[calc(100vh-80px)] px-2 pt-2">
                        <LorebookPanel />
                    </div>
                </SheetContent>
            </Sheet>

            {/* Agents Sheet */}
            <Sheet open={openPanel === "agents"} onOpenChange={(open) => !open && setOpenPanel(null)}>
                <SheetContent
                    side="right"
                    className="flex h-[100vh] w-full flex-col overflow-hidden md:min-w-[800px] md:w-auto lg:min-w-[960px] p-0"
                >
                    <SheetHeader className="sr-only">
                        <SheetTitle>Agents</SheetTitle>
                    </SheetHeader>
                    <AgentsManager />
                </SheetContent>
            </Sheet>

            {/* Prompts Sheet */}
            <Sheet open={openPanel === "prompts"} onOpenChange={(open) => !open && setOpenPanel(null)}>
                <SheetContent
                    side="right"
                    className={isPromptsExpanded
                        ? "h-[100vh] w-screen max-w-none sm:max-w-none p-0"
                        : "h-[100vh] w-full max-w-none sm:max-w-none p-0 md:w-[600px]"
                    }
                >
                    <div className="h-full flex flex-col pt-6">
                        <SheetHeader className="flex-row items-center justify-between space-y-0 px-4 pb-2 pr-12 border-b flex-shrink-0 text-left">
                            <SheetTitle>Prompts</SheetTitle>
                            <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => setIsPromptsExpanded((expanded) => !expanded)}
                                title={isPromptsExpanded ? "Collapse Prompts" : "Expand Prompts"}
                                className="hidden md:inline-flex"
                            >
                                {isPromptsExpanded ? (
                                    <Minimize className="h-4 w-4" />
                                ) : (
                                    <Maximize className="h-4 w-4" />
                                )}
                            </Button>
                        </SheetHeader>
                        <div className={isPromptsExpanded ? "flex-1 overflow-hidden" : "flex-1 overflow-y-auto px-2 pt-2"}>
                            {isPromptsExpanded ? <PromptsManager /> : <PromptsPanel />}
                        </div>
                    </div>
                </SheetContent>
            </Sheet>

            {/* Response Rules Sheet */}
            <Sheet open={openPanel === "responseRules"} onOpenChange={(open) => !open && setOpenPanel(null)}>
                <SheetContent side="right" className="h-[100vh] w-full md:min-w-[500px] md:w-[560px]">
                    <SheetHeader><SheetTitle>Response Rules</SheetTitle></SheetHeader>
                    <div className="overflow-y-auto h-[calc(100vh-80px)] px-2 pt-2"><ResponseRulesPanel /></div>
                </SheetContent>
            </Sheet>

            {/* Prompt Defaults Sheet */}
            <Sheet open={openPanel === "promptDefaults"} onOpenChange={(open) => !open && setOpenPanel(null)}>
                <SheetContent
                    side="right"
                    className="h-[100vh] w-full md:min-w-[500px] md:w-auto"
                >
                    <SheetHeader>
                        <SheetTitle>Prompt Defaults</SheetTitle>
                    </SheetHeader>
                    <div className="overflow-y-auto h-[calc(100vh-80px)] px-2 pt-2">
                        <PromptDefaultsPanel />
                    </div>
                </SheetContent>
            </Sheet>

            {/* Simple Write Settings Sheet */}
            <Sheet open={openPanel === "simpleWriteSettings"} onOpenChange={(open) => !open && setOpenPanel(null)}>
                <SheetContent
                    side="right"
                    className="h-[100vh] w-full md:min-w-[500px] md:w-auto"
                >
                    <SheetHeader>
                        <SheetTitle>Simple Write</SheetTitle>
                    </SheetHeader>
                    <div className="overflow-y-auto h-[calc(100vh-80px)] px-2 pt-2">
                        <SimpleWriteSettingsPanel />
                    </div>
                </SheetContent>
            </Sheet>

            {/* Brainstorm Sheet */}
            <Sheet open={openPanel === "brainstorm"} onOpenChange={(open) => !open && setOpenPanel(null)}>
                <SheetContent
                    side="right"
                    className={isBrainstormExpanded
                        ? "h-[100vh] w-screen max-w-none sm:max-w-none p-0"
                        : "h-[100vh] w-full max-w-none sm:max-w-none p-0 md:w-[600px] lg:w-[800px]"
                    }
                >
                    <div className="h-full flex flex-col pt-6">
                        <SheetHeader className="flex-row items-center justify-between space-y-0 px-4 pb-2 pr-12 border-b flex-shrink-0 text-left">
                            <SheetTitle>Brainstorm</SheetTitle>
                            <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => setIsBrainstormExpanded((expanded) => !expanded)}
                                title={isBrainstormExpanded ? "Collapse Brainstorm" : "Expand Brainstorm"}
                                className="hidden md:inline-flex"
                            >
                                {isBrainstormExpanded ? (
                                    <Minimize className="h-4 w-4" />
                                ) : (
                                    <Maximize className="h-4 w-4" />
                                )}
                            </Button>
                        </SheetHeader>
                        <div className="flex-1 overflow-hidden">
                            {currentStoryId ? (
                                <BrainstormPanel
                                    storyId={currentStoryId}
                                    currentChapterId={currentChapterId}
                                    onConfigurePrompts={openPromptsPanelFromCurrentPanel}
                                />
                            ) : null}
                        </div>
                    </div>
                </SheetContent>
            </Sheet>

            {/* Image Gallery Sheet */}
            <Sheet open={openPanel === "imageGallery"} onOpenChange={(open) => !open && setOpenPanel(null)}>
                <SheetContent
                    side="right"
                    className="h-[100vh] w-full md:min-w-[560px] md:w-auto p-0"
                >
                    <div className="h-full flex flex-col pt-6">
                        <SheetHeader className="px-4 pb-2 border-b flex-shrink-0 text-left">
                            <SheetTitle>Images</SheetTitle>
                        </SheetHeader>
                        <div className="flex-1 overflow-y-auto">
                            <ImageGalleryPanel />
                        </div>
                    </div>
                </SheetContent>
            </Sheet>

            {/* Backup & Delete Sheet */}
            <Sheet open={openPanel === "miscSettings"} onOpenChange={(open) => !open && setOpenPanel(null)}>
                <SheetContent
                    side="right"
                    className="h-[100vh] w-full md:min-w-[560px] md:w-auto"
                >
                    <SheetHeader>
                        <SheetTitle>Backup & Delete</SheetTitle>
                    </SheetHeader>
                    <div className="overflow-y-auto h-[calc(100vh-80px)] px-2 pt-2">
                        <MiscSettingsPanel onSiteDataChanged={onSiteDataChanged} />
                    </div>
                </SheetContent>
            </Sheet>

            {currentStoryId && currentChapterId && (
                <TimelineExtractionDialog 
                    isOpen={isExtractDialogOpen}
                    onClose={() => setIsExtractDialogOpen(false)}
                    storyId={currentStoryId}
                    chapterId={currentChapterId}
                />
            )}
        </div>
    );
}
