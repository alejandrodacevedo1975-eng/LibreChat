import { useState, useCallback } from 'react';
import { useRecoilValue } from 'recoil';
import { SquarePen } from 'lucide-react';
import { Button, Input, OGDialog, OGDialogTemplate, useToastContext } from '@librechat/client';
import { ConvoOptions } from '~/components/Conversations/ConvoOptions';
import ExportModal from '~/components/Nav/ExportConversation/ExportModal';
import { useUpdateConversationMutation } from '~/data-provider';
import { useLocalize, useNewConvo } from '~/hooks';
import { NotificationSeverity } from '~/common';
import { isTemporaryConversation } from '~/utils';
import BookmarkMenu from './Menus/BookmarkMenu';
import AddMultiConvo from './AddMultiConvo';
import { TemporaryChat } from './TemporaryChat';
import store from '~/store';

const retainView = () => {};

type Props = {
  bookmarks: boolean;
  multiConvo: boolean;
  temporaryChat: boolean;
};

function ConversationActions({ bookmarks, multiConvo, temporaryChat }: Props) {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const conversation = useRecoilValue(store.conversationByIndex(0));
  const isSubmitting = useRecoilValue(store.isSubmittingFamily(0));
  const id = conversation?.conversationId ?? '';
  const saved = Boolean(
    id && id !== 'new' && id !== 'search' && !isTemporaryConversation(conversation ?? undefined),
  );
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [titleInput, setTitleInput] = useState('');
  const update = useUpdateConversationMutation(id);
  const rename = useCallback(() => {
    setOpen(false);
    setTitleInput(conversation?.title ?? '');
    setRenaming(true);
  }, [conversation?.title]);
  const exportChat = useCallback(() => {
    setOpen(false);
    setExporting(true);
  }, []);
  const openTools = useCallback(() => {
    setOpen(false);
    setToolsOpen(true);
  }, []);
  const canUseTools = (saved && bookmarks) || multiConvo || (!saved && temporaryChat);
  const saveTitle = async () => {
    if (!saved || isSubmitting) return;
    try {
      await update.mutateAsync({
        conversationId: id,
        title: titleInput.trim() || localize('com_ui_untitled'),
      });
      setRenaming(false);
    } catch {
      showToast({
        message: localize('com_ui_rename_failed'),
        severity: NotificationSeverity.ERROR,
        showIcon: true,
      });
    }
  };
  if ((!saved || isSubmitting) && !canUseTools) return null;

  return (
    <>
      <ConvoOptions
        conversationId={saved && !isSubmitting ? id : null}
        title={conversation?.title ?? ''}
        retainView={retainView}
        renameHandler={rename}
        isPopoverActive={open}
        setIsPopoverActive={setOpen}
        isActiveConvo={true}
        headerMode={true}
        onExport={saved && !isSubmitting ? exportChat : undefined}
        onTools={canUseTools ? openTools : undefined}
      />
      <OGDialog open={renaming} onOpenChange={setRenaming}>
        <OGDialogTemplate
          title={localize('com_ui_rename_conversation')}
          main={
            <Input
              autoFocus
              aria-label={localize('com_ui_new_conversation_title')}
              maxLength={100}
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !update.isLoading) void saveTitle();
              }}
            />
          }
          buttons={
            <Button onClick={saveTitle} disabled={update.isLoading} variant="submit">
              {localize('com_ui_save')}
            </Button>
          }
          selection={undefined}
        />
      </OGDialog>
      {saved && (
        <ExportModal
          conversation={conversation}
          open={exporting}
          onOpenChange={setExporting}
        />
      )}
      <OGDialog open={toolsOpen} onOpenChange={setToolsOpen}>
        <OGDialogTemplate
          title="Herramientas de conversación"
          main={
            <div className="flex flex-col gap-4">
              {saved && bookmarks && (
                <div className="flex items-center justify-between gap-3">
                  <span>{localize('com_ui_bookmarks_add')}</span>
                  <BookmarkMenu />
                </div>
              )}
              {multiConvo && (
                <div className="flex items-center justify-between gap-3">
                  <span>{localize('com_ui_add_multi_conversation')}</span>
                  <AddMultiConvo />
                </div>
              )}
              {!saved && temporaryChat && (
                <div className="flex items-center justify-between gap-3">
                  <span>{localize('com_ui_temporary')}</span>
                  <TemporaryChat />
                </div>
              )}
            </div>
          }
          buttons={<Button onClick={() => setToolsOpen(false)}>Cerrar</Button>}
          selection={undefined}
        />
      </OGDialog>
    </>
  );
}

export default function HighlanderHeaderActions(props: Props) {
  const conversation = useRecoilValue(store.conversationByIndex(0));
  const localize = useLocalize();
  const { newConversation } = useNewConvo();
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Button
        type="button"
        size="icon"
        variant="outline"
        aria-label={localize('com_ui_new_chat')}
        title={localize('com_ui_new_chat')}
        className="shrink-0 rounded-xl bg-presentation"
        onClick={() => newConversation()}
      >
        <SquarePen className="icon-md" aria-hidden="true" />
      </Button>
      <ConversationActions key={conversation?.conversationId ?? 'new'} {...props} />
    </div>
  );
}
